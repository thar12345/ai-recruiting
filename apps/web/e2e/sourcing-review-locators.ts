import type { Locator, Page } from "@playwright/test";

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
