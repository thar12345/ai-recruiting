import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { approvalTags } from "./candidate-decision";
import { waitForLandmark } from "./landmarks";

const sourcingMessages = englishMessages.Product.Role.sourcing;
const steps = sourcingMessages.steps;
const review = sourcingMessages.review;
const resultsView = sourcingMessages.results.view;
const candidateStatusMessages = sourcingMessages.results.candidateStatus;

/** The Sourcing tab's own region, once it is in the live document. Scope every
 * page-wide text assertion that follows a load or a step switch through it:
 * the streaming container that can still hold a second copy of the markup is
 * outside this landmark (see `waitForLandmark`). */
export function sourcingWorkspace(page: Page): Promise<Locator> {
  return waitForLandmark(
    page.getByRole("region", {
      exact: true,
      name: sourcingMessages.chat.title,
    }),
  );
}

/** The words a candidate's status reads once approved through the dialog
 * (PRO-370). `reason` is the approval tag the Member picked, the dialog's
 * default pick unless a test chose others. */
export function approvedStatus(
  reason: string = approvalTags.strong_trajectory,
): string {
  return candidateStatusMessages.approvedWithReason.replace("{reason}", reason);
}

/** The words a candidate's status reads once rejected for `reason`. */
export function rejectedStatus(reason: string): string {
  return candidateStatusMessages.rejected.replace("{reason}", reason);
}

/** A rejection with no saved reason reads as this alone. */
export const rejectedNoReasonStatus = candidateStatusMessages.rejectedNoReason;

/** An eligible candidate still to decide. */
export const undecidedEligibleStatus =
  candidateStatusMessages.undecidedEligible;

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
 * is given, the "View N in Outreach" link, which is absent for none. The
 * count is asserted first because it waits for the refreshed page, which
 * carries the ready count with it. */
export async function expectReviewProgress(
  page: Page,
  progress: Readonly<{
    undecided: number;
    ready?: number;
    /** The "X of Y decided" line of the run (PRO-370). */
    decided?: Readonly<{ done: number; of: number }>;
  }>,
): Promise<void> {
  await expect(reviewRunPicker(page)).toHaveText(
    new RegExp(` · ${progress.undecided} undecided$`, "u"),
  );
  if (progress.decided !== undefined) {
    await expect(
      page.getByRole("status").filter({
        hasText: review.progress
          .replace("{decided, number}", String(progress.decided.done))
          .replace("{total, number}", String(progress.decided.of)),
      }),
    ).toBeVisible();
  }
  if (progress.ready === undefined) return;
  // The Focus view's all-decided panel repeats the header's link.
  const outreach = page.getByRole("link", {
    name: new RegExp(
      `^${sourcingMessages.reviewRuns.viewInOutreach.replace("{count, number}", "[\\d,]+")}$`,
      "u",
    ),
  });
  if (progress.ready === 0) {
    await expect(outreach).toHaveCount(0);
  } else {
    await expect(outreach.first()).toHaveText(
      sourcingMessages.reviewRuns.viewInOutreach.replace(
        "{count, number}",
        new Intl.NumberFormat("en").format(progress.ready),
      ),
    );
  }
}

/** A candidate's name as an accessible-name prefix. A name followed by a
 * digit is another candidate ("Candidate 1" is not "Candidate 10"). */
function namePrefix(name: string): RegExp {
  return new RegExp(`^${name}(?!\\d)`, "u");
}

/** The Focus view's list of the page's candidates (PRO-370). */
export function reviewCandidateList(page: Page): Locator {
  return page.getByRole("region", { name: review.listLabel });
}

/** One candidate's item in the Focus list: a button whose name starts with the
 * candidate's name and carries their status and score. `aria-current="true"`
 * marks the selection. At phone width the list hides once a candidate is
 * chosen. */
export function candidateItem(page: Page, name: string): Locator {
  return reviewCandidateList(page).getByRole("button", {
    name: namePrefix(name),
  });
}

/** The Focus view's pane for the selected candidate. */
export function candidateDetail(page: Page): Locator {
  return page.getByRole("region", { name: review.detailLabel });
}

/** The selected candidate's Approve and next button (PRO-370). It exists only
 * while the commands would accept a decision on that candidate. */
export function approveAndNextButton(page: Page): Locator {
  return candidateDetail(page).getByRole("button", {
    name: review.approveAndNext,
    exact: true,
  });
}

/** Chooses `name` in the Focus list, waits until the detail pane shows them
 * and returns the pane. Idempotent: a candidate whose pane is already open is
 * not clicked again. At phone width the default selection has no pane open
 * until it is chosen, so it is clicked; once a choice is made the list is
 * hidden, so only the candidate already open can be opened there. */
export async function openCandidate(
  page: Page,
  name: string,
): Promise<Locator> {
  const item = candidateItem(page, name);
  const detail = candidateDetail(page);
  const heading = detail.getByRole("heading", {
    level: 3,
    name: namePrefix(name),
  });
  if (!(await heading.isVisible())) await item.click();
  await expect(heading).toBeVisible();
  // At phone width the list is hidden behind an open pane, so the selection
  // can only be read where the list shows.
  if (await item.isVisible()) {
    await expect(item).toHaveAttribute("aria-current", "true");
  }
  return detail;
}

/** Switches the Review step to Focus or Cards through the header's toggle and
 * waits until the address names it. Idempotent. */
export async function switchReviewView(
  page: Page,
  view: "cards" | "focus",
): Promise<void> {
  const link = page
    .getByRole("group", { name: resultsView.label, exact: true })
    .getByRole("link", {
      name: view === "cards" ? resultsView.cards : resultsView.focus,
      exact: true,
    });
  if ((await link.getAttribute("aria-current")) !== "page") await link.click();
  await expect(link).toHaveAttribute("aria-current", "page");
  if (view === "cards") await expect(page).toHaveURL(/[?&]resultsView=cards/u);
  else await expect(page).not.toHaveURL(/[?&]resultsView=/u);
}
