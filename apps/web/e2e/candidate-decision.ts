import {
  expect,
  type Locator,
  type Page,
  type Response,
  type Route,
} from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectHydrated } from "./hydration";

const decision = englishMessages.Product.Role.sourcing.results.decision;
const approveDialog = decision.approveDialog;
const rejection = englishMessages.Product.rejection;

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
  // The card is server-rendered; until it hydrates the click opens nothing.
  await expectHydrated(trigger);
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

function isDecisionRequest(request: {
  method: () => string;
  url: () => string;
}): boolean {
  return (
    request.method() === "POST" &&
    new URL(request.url()).pathname.endsWith("/sourcing")
  );
}

/**
 * The server's answer to the next decision's action, which Next posts to the
 * page's own path. A decision shows the moment it is confirmed and is saved
 * after, so a spec that reads the stored rows must wait for this first. Start
 * it before the click that confirms, and await it after.
 */
export function nextDecisionResponse(page: Page): Promise<Response> {
  const response = page.waitForResponse((candidate) =>
    isDecisionRequest(candidate.request()),
  );
  // A spec that fails before it awaits must not also fail on this timeout.
  response.catch(() => undefined);
  return response;
}

/**
 * Holds every decision's action POST until the spec releases it, so the screen
 * can be read while the server has not answered. Posts are held in the order
 * they arrive; the queue sends the next one only after the last was answered.
 */
export async function holdDecisionPosts(page: Page): Promise<
  Readonly<{
    /** How many posts have arrived and not been released. */
    held: () => number;
    /** Answers the oldest held post as the server would. */
    release: () => Promise<void>;
    /** Fails the oldest held post as a lost connection would. */
    drop: () => Promise<void>;
    stop: () => Promise<void>;
  }>
> {
  const routes: Route[] = [];
  const handler = async (route: Route) => {
    if (!isDecisionRequest(route.request())) {
      await route.continue();
      return;
    }
    routes.push(route);
  };
  await page.route("**/roles/**/sourcing**", handler);
  return Object.freeze({
    drop: async () => {
      await routes.shift()?.abort("connectionfailed");
    },
    held: () => routes.length,
    release: async () => {
      await routes.shift()?.continue();
    },
    stop: async () => {
      await page.unroute("**/roles/**/sourcing**", handler);
    },
  });
}

/**
 * Approves one candidate the way a Member does: opens the row's or card's
 * Approve dialog, picks tags, writes the note if there is one, confirms with
 * the dialog's own Approve and waits for the dialog to close. Approval has no
 * one-click path. The decision shows as soon as the dialog closes, so this
 * also waits for the server to record it.
 */
export async function approveCandidate(
  page: Page,
  trigger: Locator,
  choice: ApprovalChoice = {},
): Promise<void> {
  const saved = nextDecisionResponse(page);
  const dialog = await openApprovalDialog(page, trigger);
  await submitApproval(dialog, choice);
  await expect(dialog).toBeHidden();
  await saved;
}

/**
 * Rejects one candidate with a review standard: opens the Reject dialog from
 * `trigger`, picks `standard` and waits for the dialog to close and for the
 * server to record the rejection.
 */
export async function rejectCandidate(
  page: Page,
  trigger: Locator,
  standard: string,
): Promise<void> {
  const saved = nextDecisionResponse(page);
  await expectHydrated(trigger);
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: rejection.title });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: standard }).click();
  await expect(dialog).toBeHidden();
  await saved;
}
