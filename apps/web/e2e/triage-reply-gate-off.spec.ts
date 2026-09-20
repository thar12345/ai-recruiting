import type { Locator, Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { expect, test } from "./authenticated-test";
import { waitForLandmark, workspaceMain } from "./landmarks";
import {
  createTriageFixture,
  prepareReplyableThread,
  readLatestReplySend,
  readTriageThread,
  type TriageFixture,
  type TriageFixtureThread,
} from "./triage-fixture";

/**
 * Triage with the inbox and the classifier open and `TRIAGE_REPLY_SEND_ENABLED`
 * off (`playwright.triage-reply-gate-off.config.ts`): the configuration this
 * feature ships in first, and the one no browser suite rendered. The Triage
 * suite pins every gate on and `app.spec.ts` pins them all off, so neither can
 * show that the thread still reads and decides while Reply alone is shut.
 *
 * The thread is prepared as fully replyable first — connected provider, ready
 * mailbox, an outbound message to answer — so the gate is the only thing left
 * that can hold Reply off, and §F's reason line says so by name.
 */

const triage = englishMessages.Product.Triage;
const replyCopy = triage.reply;

function message(
  template: string,
  values: Readonly<Record<string, string | number>>,
): string {
  return template.replace(/\{(\w+)\}/gu, (whole, key: string) => {
    const value = values[key];
    return value === undefined ? whole : String(value);
  });
}

function threadRegion(page: Page, name: string): Locator {
  return workspaceMain(page).getByRole("region", { exact: true, name });
}

function decisionsRegion(scope: Locator): Locator {
  return scope.getByRole("group", { exact: true, name: triage.actions.region });
}

function actionButton(
  scope: Locator,
  name: "decline" | "not_interested" | "reply" | "submit",
): Locator {
  return decisionsRegion(scope).getByRole("button", {
    exact: true,
    name: triage.actions[name],
  });
}

function composerOf(scope: Locator, thread: TriageFixtureThread): Locator {
  return scope.getByRole("group", {
    exact: true,
    name: message(replyCopy.region, { candidate: thread.candidateName }),
  });
}

async function openThread(
  page: Page,
  thread: TriageFixtureThread,
): Promise<Locator> {
  await page.goto(`/triage?thread=${thread.conversationId}`);
  await waitForLandmark(workspaceMain(page));
  await waitForLandmark(threadRegion(page, thread.candidateName));
  // The deep link opens the unread thread, which moves its version. Wait for
  // that write so nothing here races the page's own open.
  await expect
    .poll(
      async () => (await readTriageThread(thread.conversationId)).triageState,
    )
    .toBe("open");
  await page.reload();
  return waitForLandmark(threadRegion(page, thread.candidateName));
}

test.describe("Triage with reply sending off", () => {
  let fixture: TriageFixture;

  test.beforeEach(async ({ syntheticSession }) => {
    fixture = await createTriageFixture(syntheticSession.ids.memberId);
  });

  test("TS32: the thread reads and decides while Reply alone is off with its reason", async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    const { interested } = fixture.threads;
    const sender = await prepareReplyableThread(interested.conversationId);
    // The reason names the mailbox a send would have left from, so the CPL is
    // told which inbox to answer from by hand. That is the thread's own
    // mailbox, which is what this fixture prepared.
    const gateReason = message(triage.actions.reason.reply_send_disabled, {
      address: sender.mailboxAddress,
    });

    const region = await openThread(page, interested);

    // The inbox gate is open: the thread renders, history and all.
    await expect(
      region.getByRole("group", { exact: true, name: triage.messages.region }),
    ).toBeVisible();

    // §F: Reply is disabled and keeps its reason in the button's description
    // and on the muted line beneath the row.
    const reply = actionButton(region, "reply");
    await expect(reply).toBeVisible();
    await expect(reply).toBeDisabled();
    await expect(reply).toHaveAccessibleDescription(gateReason);
    await expect(
      decisionsRegion(region).getByText(gateReason, { exact: true }),
    ).toBeVisible();

    // Only Reply. The rest of the row is a working decision row, which is what
    // separates this state from the whole tab being unavailable.
    await expect(actionButton(region, "decline")).toBeEnabled();
    await expect(actionButton(region, "not_interested")).toBeEnabled();

    // Pressing it opens no composer and queues nothing. The press is forced
    // past actionability on purpose: §F keeps the button focusable so its
    // reason stays reachable, and Playwright reads `aria-disabled` as disabled,
    // so only a forced press reaches the handler that has to refuse.
    await reply.click({ force: true });
    await expect(composerOf(region, interested)).toHaveCount(0);

    // A reload is a full round trip: a send the press had queued would be on
    // the thread and in the table by the time this comes back.
    await page.reload();
    const reloaded = await waitForLandmark(
      threadRegion(page, interested.candidateName),
    );
    await expect(
      reloaded.getByText(triage.banners.replySending, { exact: true }),
    ).toHaveCount(0);
    await expect(actionButton(reloaded, "reply")).toBeDisabled();
    expect(await readLatestReplySend(interested.conversationId)).toBeNull();

    await expectNoAccessibilityViolations({
      attachmentName: "triage-reply-gate-off",
      page,
      testInfo,
    });
  });

  /**
   * The mailbox a reply would leave from is the sending inbox of the thread's
   * most recent outbound email (`private.triage_thread_reply_mailbox`), and
   * only `prepareReplyableThread` writes one. An untouched thread therefore
   * resolves no sender, and the reason has no address to name: it points at
   * the mailbox in words instead of dead-ending or printing a raw placeholder.
   */
  test("TS32: the reason names the mailbox in words when the thread resolves none", async ({
    page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    const { needsLabel } = fixture.threads;

    const region = await openThread(page, needsLabel);
    const reason = triage.actions.reason.reply_send_disabledNoMailbox;

    const reply = actionButton(region, "reply");
    await expect(reply).toBeDisabled();
    await expect(reply).toHaveAccessibleDescription(reason);
    await expect(
      decisionsRegion(region).getByText(reason, { exact: true }),
    ).toBeVisible();
  });
});
