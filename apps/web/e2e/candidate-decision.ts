import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";

const decision = englishMessages.Product.Role.sourcing.results.decision;
const approveDialog = decision.approveDialog;

/** The English label of each approval tag, as a Member reads it. */
export const approvalTags = approveDialog.tags;

export type ApprovalChoice = Readonly<{
  /** Tags in the order the Member picks them. */
  tags?: readonly string[];
  note?: string;
}>;

/** Opens the Approve dialog from a row's or card's Approve button. */
export async function openApprovalDialog(
  page: Page,
  trigger: Locator,
): Promise<Locator> {
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: approveDialog.title });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** Picks the tags, writes the note and presses the dialog's Approve. It does
 * not wait for the dialog to close, so a refusal can be read inside it. */
export async function submitApproval(
  dialog: Locator,
  choice: ApprovalChoice = {},
): Promise<void> {
  for (const tag of choice.tags ?? [approvalTags.strong_trajectory])
    await dialog.getByRole("button", { name: tag, exact: true }).click();
  if (choice.note !== undefined)
    await dialog
      .getByRole("textbox", { name: approveDialog.noteLabel })
      .fill(choice.note);
  await dialog
    .getByRole("button", { name: approveDialog.save, exact: true })
    .click();
}

/**
 * Approves one candidate the way a Member does: opens the row's or card's
 * Approve dialog, picks tags, writes the note if there is one, confirms with
 * the dialog's own Approve and waits for the dialog to close. Approval has no
 * one-click path.
 */
export async function approveCandidate(
  page: Page,
  trigger: Locator,
  choice: ApprovalChoice = {},
): Promise<void> {
  const dialog = await openApprovalDialog(page, trigger);
  await submitApproval(dialog, choice);
  await expect(dialog).toBeHidden();
}
