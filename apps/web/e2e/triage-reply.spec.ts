import type { Locator, Page, TestInfo } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { expect, test } from "./authenticated-test";
import { waitForLandmark, workspaceMain } from "./landmarks";
import {
  answerReplySendAsWorker,
  archiveTriageRole,
  claimReplySendAsWorker,
  completeMessageDraftAsWorker,
  createTriageFixture,
  haltReplyMailbox,
  prepareReplyableThread,
  readDraftRegenerateFeedback,
  readLatestReplyDraftJob,
  readLatestReplySend,
  readTriageThread,
  recordFollowUpReply,
  retireReplyMailbox,
  withReplyDraftPromptActive,
  type TriageFixture,
  type TriageFixtureThread,
  type TriageNoteDraftJob,
  type TriageReplySendRecord,
  type TriageReplySender,
} from "./triage-fixture";

/**
 * Reply against the real database, on the Triage suite's gate-open server
 * (`playwright.triage.config.ts`, which opens `TRIAGE_REPLY_SEND_ENABLED` for
 * the web runtime alone). No worker runs and nothing reaches OpenAI or
 * Instantly: a reply draft is finished through the worker login the way
 * `generate-message-draft-v1` would, and a queued send is claimed and settled
 * through it the way `send-triage-reply-v1` would after the provider answered
 * — accepted, refused or lost. That is this suite's fake reply-send port.
 *
 * The reply prompt must already be active after migrations. Stories that are
 * not about drafting choose Write it myself while the fake worker is idle.
 */

const triage = englishMessages.Product.Triage;
const replyCopy = triage.reply;

/** The composer polls the draft every three seconds; allow a few ticks. */
const draftPollTimeout = 15_000;
/** The open thread is polled on the twenty-second tick while a composer is dirty. */
const threadPollTimeout = 45_000;

function message(
  template: string,
  values: Readonly<Record<string, string | number>>,
): string {
  return template.replace(/\{(\w+)\}/gu, (whole, key: string) => {
    const value = values[key];
    return value === undefined ? whole : String(value);
  });
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function firstName(thread: TriageFixtureThread): string {
  return thread.candidateName.split(" ")[0] ?? thread.candidateName;
}

function threadRegion(page: Page, name: string): Locator {
  return workspaceMain(page).getByRole("region", { exact: true, name });
}

function decisionsRegion(scope: Locator): Locator {
  return scope.getByRole("group", { exact: true, name: triage.actions.region });
}

function replyButton(scope: Locator): Locator {
  return decisionsRegion(scope).getByRole("button", {
    exact: true,
    name: triage.actions.reply,
  });
}

function composerOf(scope: Locator, thread: TriageFixtureThread): Locator {
  return scope.getByRole("group", {
    exact: true,
    name: message(replyCopy.region, { candidate: thread.candidateName }),
  });
}

function bodyField(composer: Locator): Locator {
  return composer.getByRole("textbox", {
    exact: true,
    name: replyCopy.bodyLabel,
  });
}

function sendButton(composer: Locator): Locator {
  return composer.getByRole("button", { exact: true, name: replyCopy.send });
}

async function openThread(
  page: Page,
  thread: TriageFixtureThread,
): Promise<Locator> {
  await page.goto(`/triage?thread=${thread.conversationId}`);
  await waitForLandmark(workspaceMain(page));
  await waitForLandmark(threadRegion(page, thread.candidateName));
  // The deep link opens the unread thread, which moves its version. Wait for
  // that write so a send never conflicts with the page's own open.
  await expect
    .poll(
      async () => (await readTriageThread(thread.conversationId)).triageState,
    )
    .toBe("open");
  await page.reload();
  return waitForLandmark(threadRegion(page, thread.candidateName));
}

async function openComposer(
  region: Locator,
  thread: TriageFixtureThread,
): Promise<Locator> {
  await expect(replyButton(region)).toBeEnabled();
  await replyButton(region).click();
  const composer = composerOf(region, thread);
  await expect(composer).toBeVisible();
  return composer;
}

/** Choose manual composition while the provider-free draft job is pending. */
async function writeByHand(composer: Locator, text: string): Promise<void> {
  await expect(bodyField(composer)).toHaveAttribute(
    "placeholder",
    replyCopy.drafting,
  );
  await composer
    .getByRole("button", { exact: true, name: replyCopy.writeItMyself })
    .first()
    .click();
  await bodyField(composer).fill(text);
}

async function waitForSend(
  conversationId: string,
  matches: (send: TriageReplySendRecord) => boolean,
): Promise<TriageReplySendRecord> {
  let found: TriageReplySendRecord | null = null;
  await expect
    .poll(async () => {
      const send = await readLatestReplySend(conversationId);
      found = send !== null && matches(send) ? send : null;
      return found !== null;
    })
    .toBe(true);
  if (found === null) throw new Error("Reply send missing");
  return found;
}

async function waitForDraftJob(
  conversationId: string,
  matches: (job: TriageNoteDraftJob) => boolean,
): Promise<TriageNoteDraftJob> {
  let found: TriageNoteDraftJob | null = null;
  await expect
    .poll(async () => {
      const job = await readLatestReplyDraftJob(conversationId);
      found = job !== null && matches(job) ? job : null;
      return found !== null;
    })
    .toBe(true);
  if (found === null) throw new Error("Reply draft job missing");
  return found;
}

function senderName(sender: TriageReplySender): string {
  return `${sender.firstName} ${sender.lastName}`;
}

async function audit(
  page: Page,
  testInfo: TestInfo,
  attachmentName: string,
): Promise<void> {
  await expect
    .poll(() =>
      page
        .locator('[data-slot="sidebar-inset"]')
        .evaluate((element) => element.scrollWidth - element.clientWidth),
    )
    .toBeLessThanOrEqual(1);
  await expectNoAccessibilityViolations({ attachmentName, page, testInfo });
}

test.describe("Triage reply", () => {
  let fixture: TriageFixture;

  test.beforeEach(async ({ syntheticSession }) => {
    fixture = await createTriageFixture(syntheticSession.ids.memberId);
  });

  test("flows R1–R8: drafts, regenerates, keeps the edit, queues and confirms the reply", async ({
    member,
    page,
  }) => {
    test.slow();
    await page.setViewportSize({ height: 900, width: 1440 });
    const { interested } = fixture.threads;
    const sender = await prepareReplyableThread(interested.conversationId);

    await withReplyDraftPromptActive(async () => {
      const region = await openThread(page, interested);
      // R1: Reply is on, and opens the composer above the row.
      const composer = await openComposer(region, interested);
      await expect(
        composer.getByText(
          message(replyCopy.replyAs, {
            address: sender.mailboxAddress,
            name: senderName(sender),
          }),
        ),
      ).toBeVisible();
      await expect(
        composer.getByText(
          message(replyCopy.closing, {
            company: fixture.companyName,
            name: senderName(sender),
            title: sender.title,
          }),
          { exact: true },
        ),
      ).toBeVisible();
      await expect(decisionsRegion(region)).toBeVisible();

      // R2: drafting, Send off.
      const firstJob = await waitForDraftJob(
        interested.conversationId,
        (job) => job.triggerKind === "first_draft",
      );
      const body = bodyField(composer);
      await expect(body).toHaveAttribute("readonly", "");
      await expect(body).toHaveAttribute("placeholder", replyCopy.drafting);
      await expect(sendButton(composer)).toBeDisabled();

      // R3: TS43, the draft arrives on the next poll.
      const firstText = `Thanks ${firstName(interested)}. Tuesday at ten works for a first call.`;
      const firstDraftId = await completeMessageDraftAsWorker(
        firstJob.jobId,
        firstText,
      );
      await expect(body).toHaveValue(firstText, { timeout: draftPollTimeout });
      await expect(
        composer.getByText(replyCopy.assistantDraft, { exact: true }),
      ).toBeVisible();
      await expect(sendButton(composer)).toBeEnabled();

      // R5–R6: what was wrong is recorded against the draft it replaces.
      await composer
        .getByRole("button", { exact: true, name: replyCopy.regenerate })
        .click();
      const complaints = composer.getByRole("group", {
        exact: true,
        name: triage.submit.regeneratePanel.complaintsLabel,
      });
      await complaints
        .getByRole("checkbox", {
          exact: true,
          name: triage.submit.regeneratePanel.complaints.wrong_tone,
        })
        .click();
      await composer
        .getByRole("button", {
          exact: true,
          name: triage.submit.regeneratePanel.confirm,
        })
        .click();
      const secondJob = await waitForDraftJob(
        interested.conversationId,
        (job) => job.triggerKind === "regenerate",
      );
      expect(secondJob.previousDraftId).toBe(firstDraftId);
      await expect
        .poll(async () =>
          (await readDraftRegenerateFeedback(interested.conversationId)).map(
            (feedback) => [feedback.draftKind, feedback.complaints],
          ),
        )
        .toEqual([["candidate_reply", ["wrong_tone"]]]);
      const secondText = `Great to hear, ${firstName(interested)}. Does Tuesday at ten suit you?`;
      const secondDraftId = await completeMessageDraftAsWorker(
        secondJob.jobId,
        secondText,
      );
      await expect(body).toHaveValue(secondText, {
        timeout: draftPollTimeout,
      });

      // R4: an edit is the Member's and is sent as typed.
      const edited = `${secondText} I will send an invite.`;
      await body.fill(edited);
      await expect(
        composer.getByText(replyCopy.assistantDraft, { exact: true }),
      ).toHaveCount(0);
      // §J's footnote is both sentences about what pressing Send does, and it
      // is Send's own description, so the reassurance reaches a Member reading
      // the button rather than only a Member reading the caption.
      const sendFootnote = `${replyCopy.doesNotRestartSequence} ${replyCopy.suppressionChecked}`;
      await expect(
        composer.getByText(sendFootnote, { exact: true }),
      ).toBeVisible();
      await expect(sendButton(composer)).toHaveAccessibleDescription(
        sendFootnote,
      );

      // R7: TS57, the send is queued, the composer collapses and Reply is off.
      await sendButton(composer).click();
      await expect(composer).toBeHidden();
      await expect(
        region.getByText(triage.banners.replySending, { exact: true }),
      ).toBeVisible();
      await expect(replyButton(region)).toBeDisabled();
      await expect(replyButton(region)).toHaveAccessibleDescription(
        triage.actions.reason.reply_in_flight,
      );
      const queued = await waitForSend(
        interested.conversationId,
        (send) => send.status === "queued",
      );
      expect(queued).toMatchObject({
        bodyText: edited,
        draftId: secondDraftId,
        errorCode: null,
      });

      // R8: the worker sends it once; the reply appears with its sender.
      await answerReplySendAsWorker(queued.sendId, { kind: "accepted" });
      // Once is the send's own doing, not the spec calling once: a duplicated
      // delivery is refused the claim, so it can never reach the provider.
      expect(await claimReplySendAsWorker(queued.sendId)).toEqual({
        outcome: "stale",
        refusalCode: null,
      });
      await page.reload();
      const confirmed = await waitForLandmark(
        threadRegion(page, interested.candidateName),
      );
      await expect(
        confirmed.getByText(triage.banners.replySending, { exact: true }),
      ).toHaveCount(0);
      const [beforeDate = "", afterDate = ""] = triage.messages.replySentBy
        .replace("{name}", senderName(sender))
        .replace("{address}", sender.mailboxAddress)
        .replace("{member}", member.displayName)
        .split("{date}");
      await expect(
        confirmed.getByText(
          new RegExp(
            `^${escapeRegExp(beforeDate)}\\S+ \\S+${escapeRegExp(afterDate)}$`,
            "u",
          ),
        ),
      ).toBeVisible();
      await expect(replyButton(confirmed)).toBeEnabled();
      expect(
        await readLatestReplySend(interested.conversationId),
      ).toMatchObject({ status: "sent" });
    });
  });

  test("flow R9 and TS58: a refused send reopens the composer holding the text, with Reply off and its reason", async ({
    page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    const { interested } = fixture.threads;
    await prepareReplyableThread(interested.conversationId);
    const region = await openThread(page, interested);
    const composer = await openComposer(region, interested);
    const text = "Tuesday at ten works. Talk then.";
    await writeByHand(composer, text);
    await sendButton(composer).click();
    await expect(composer).toBeHidden();
    const queued = await waitForSend(
      interested.conversationId,
      (send) => send.status === "queued",
    );

    // The mailbox was retired before the worker reached it: the claim refuses.
    await retireReplyMailbox(interested.conversationId);
    expect(await claimReplySendAsWorker(queued.sendId)).toEqual({
      outcome: "refused",
      refusalCode: "mailbox_unusable",
    });
    await page.reload();
    const refused = await waitForLandmark(
      threadRegion(page, interested.candidateName),
    );
    await expect(
      refused.getByText(
        message(triage.banners.replyNotSent, {
          reason: triage.banners.replyNotSentReason.mailbox_unusable,
        }),
        { exact: true },
      ),
    ).toBeVisible();
    // TS58 never reopens by itself: the Member asks to edit and resend.
    const reopened = composerOf(refused, interested);
    await expect(reopened).toHaveCount(0);
    await refused
      .getByRole("button", { exact: true, name: triage.banners.editAndResend })
      .click();
    await expect(bodyField(reopened)).toHaveValue(text);
    await expect(sendButton(reopened)).toBeDisabled();
    await expect(replyButton(refused)).toHaveAccessibleDescription(
      triage.actions.reason.mailbox_unusable,
    );

    // Discard puts the kept text and its banner away.
    await reopened
      .getByRole("button", { exact: true, name: replyCopy.discard })
      .click();
    await expect(reopened).toBeHidden();
    await expect(
      refused.getByText(
        message(triage.banners.replyNotSent, {
          reason: triage.banners.replyNotSentReason.mailbox_unusable,
        }),
        { exact: true },
      ),
    ).toHaveCount(0);

    // A reload shows the banner again, and still no composer.
    await page.reload();
    const reloaded = await waitForLandmark(
      threadRegion(page, interested.candidateName),
    );
    await expect(
      reloaded.getByRole("button", {
        exact: true,
        name: triage.banners.editAndResend,
      }),
    ).toBeVisible();
    await expect(composerOf(reloaded, interested)).toHaveCount(0);
  });

  test("a late reply to an archived Role is answered by hand from its released mailbox", async ({
    page,
    syntheticSession,
  }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    const { interested } = fixture.threads;
    await prepareReplyableThread(interested.conversationId);
    await archiveTriageRole(syntheticSession.ids, fixture.roleId);
    const region = await openThread(page, interested);
    const composer = await openComposer(region, interested);
    // No draft is offered: the reply prompt does not know the Role is closed.
    await expect(bodyField(composer)).toHaveValue("");
    await expect(
      composer.getByRole("button", {
        exact: true,
        name: replyCopy.writeItMyself,
      }),
    ).toHaveCount(0);
    await bodyField(composer).fill(
      "Thanks for coming back to us. The role has now been filled.",
    );
    await sendButton(composer).click();
    await expect(composer).toBeHidden();
    const queued = await waitForSend(
      interested.conversationId,
      (send) => send.status === "queued",
    );
    expect(await readLatestReplyDraftJob(interested.conversationId)).toBeNull();
    // The worker's claim is what reaches the provider; it accepts the
    // archived Role's thread too.
    expect(await claimReplySendAsWorker(queued.sendId)).toEqual({
      outcome: "claimed",
      refusalCode: null,
    });
  });

  test("T24 and flow R11: a health halt leaves Reply on, and a lost provider answer keeps it off (TS29, TS44)", async ({
    page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    const { interested } = fixture.threads;
    await prepareReplyableThread(interested.conversationId);
    await haltReplyMailbox(interested.conversationId);
    const region = await openThread(page, interested);
    const composer = await openComposer(region, interested);
    await writeByHand(composer, "Happy to talk on Tuesday.");
    await sendButton(composer).click();
    await expect(composer).toBeHidden();
    const queued = await waitForSend(
      interested.conversationId,
      (send) => send.status === "queued",
    );

    await answerReplySendAsWorker(queued.sendId, {
      code: "provider_timeout",
      kind: "ambiguous",
    });
    await page.reload();
    const lost = await waitForLandmark(
      threadRegion(page, interested.candidateName),
    );
    await expect(
      lost.getByText(triage.banners.replyMayHaveSent, { exact: true }),
    ).toBeVisible();
    await expect(
      lost.getByText(triage.banners.replySending, { exact: true }),
    ).toHaveCount(0);
    await expect(replyButton(lost)).toBeDisabled();
    await expect(replyButton(lost)).toHaveAccessibleDescription(
      triage.actions.reason.reply_in_flight,
    );
    await expect(composerOf(lost, interested)).toHaveCount(0);
  });

  test("flow R10: the candidate writes again while the Member types, and the text is kept", async ({
    page,
  }) => {
    test.slow();
    await page.setViewportSize({ height: 900, width: 1440 });
    const { interested } = fixture.threads;
    await prepareReplyableThread(interested.conversationId);
    const region = await openThread(page, interested);
    const composer = await openComposer(region, interested);
    const text = "Tuesday at ten works.";
    await writeByHand(composer, text);

    await recordFollowUpReply(
      interested.conversationId,
      "Actually, could we make it Wednesday?",
    );
    await expect(
      composer.getByText(
        message(replyCopy.wroteAgain, { first: firstName(interested) }),
        { exact: true },
      ),
    ).toBeVisible({ timeout: threadPollTimeout });
    await expect(bodyField(composer)).toHaveValue(text);
    await expect(sendButton(composer)).toBeEnabled();

    // The new reply moves the thread's version. The composer sends on the
    // version its last poll read; if the thread moved again after that poll,
    // the send is refused as changed, the thread is read again and the same
    // press goes through.
    await expect(async () => {
      if (await composer.isVisible()) await sendButton(composer).click();
      await expect(composer).toBeHidden({ timeout: 5_000 });
    }).toPass({ timeout: threadPollTimeout });
    await expect(
      region.getByText(triage.banners.replySending, { exact: true }),
    ).toBeVisible();
    expect(
      await waitForSend(
        interested.conversationId,
        (send) => send.status === "queued",
      ),
    ).toMatchObject({ bodyText: text });
  });

  test("passes axe with the composer open at every width", async ({
    page,
  }, testInfo) => {
    test.slow();
    const { interested } = fixture.threads;
    await prepareReplyableThread(interested.conversationId);
    for (const viewport of [
      { height: 900, width: 1440 },
      { height: 1000, width: 768 },
      { height: 844, width: 390 },
    ]) {
      await page.setViewportSize(viewport);
      const region = await openThread(page, interested);
      const composer = await openComposer(region, interested);
      await expect(bodyField(composer)).toHaveAttribute(
        "placeholder",
        replyCopy.drafting,
      );
      await expect(bodyField(composer)).toHaveAttribute("aria-busy", "true");
      // A loading placeholder must remain readable throughout an animation,
      // including its faded midpoint if a pulse is reintroduced.
      await bodyField(composer).evaluate((element) => {
        for (const animation of element.getAnimations()) {
          const duration = animation.effect?.getTiming().duration;
          if (typeof duration === "number") {
            animation.pause();
            animation.currentTime = duration / 2;
          }
        }
      });
      await audit(page, testInfo, `triage-reply-${viewport.width}-axe`);
      await testInfo.attach(`reply-loading-${viewport.width}-light`, {
        body: await composer.screenshot(),
        contentType: "image/png",
      });
      await page.emulateMedia({ colorScheme: "dark" });
      await audit(page, testInfo, `triage-reply-${viewport.width}-dark-axe`);
      await testInfo.attach(`reply-loading-${viewport.width}-dark`, {
        body: await composer.screenshot(),
        contentType: "image/png",
      });
      await page.emulateMedia({ colorScheme: "light" });
    }
  });
});
