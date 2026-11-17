import type { Locator, Page, TestInfo } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { expect, test } from "./authenticated-test";
import { waitForLandmark, workspaceMain } from "./landmarks";
import {
  completeMessageDraftAsWorker,
  createOtherTriageMember,
  createTriageFixture,
  failMessageDraftAsWorker,
  readDraftRegenerateFeedback,
  readLatestNoteDraftJob,
  readSubmitFacts,
  readTriageSubmissions,
  readCardLogoState,
  readTriageThread,
  recordFollowUpReply,
  removeOtherTriageMember,
  seedPersonLinkedIn,
  seedProfileSnapshot,
  seedOutboundEmail,
  seedProfileSnapshotWithVisuals,
  setRoleClientReview,
  tagThreadAsOtherMember,
  withSubmissionNotePromptActive,
  type TriageFixture,
  type TriageFixtureThread,
  type TriageNoteDraftJob,
} from "./triage-fixture";

/**
 * Submit against the real database, on the Triage suite's gate-open server
 * (`playwright.triage.config.ts`). No worker runs and nothing contacts a
 * provider: a note draft is finished or failed through the worker login the
 * way `generate-message-draft-v1` would, and the submission waits as
 * `awaiting_delivery` because Slack delivery does not exist yet.
 *
 * Nothing in V1 produces a profile snapshot for a Triage candidate, so the
 * drafting story seeds one; the stories without one are what every real
 * environment sees today (decision 1).
 */

const triage = englishMessages.Product.Triage;
const submitCopy = triage.submit;

/** The dialog polls the draft every three seconds; allow a few ticks. */
const draftPollTimeout = 15_000;

/** Fills an ICU message's simple arguments. */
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

/** A template with a formatted `{date}` left to match any short date. */
function withAnyDate(
  template: string,
  values: Readonly<Record<string, string>>,
): RegExp {
  const [before = "", after = ""] = template.split("{date}");
  return new RegExp(
    `^${escapeRegExp(message(before, values))}\\S+ \\S+${escapeRegExp(
      message(after, values),
    )}$`,
    "u",
  );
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

async function openThread(
  page: Page,
  thread: TriageFixtureThread,
): Promise<Locator> {
  await page.goto(`/triage?thread=${thread.conversationId}`);
  await waitForLandmark(workspaceMain(page));
  await waitForLandmark(threadRegion(page, thread.candidateName));
  // The deep link opens the unread thread, which moves its version. Wait for
  // that write so a submission never conflicts with the page's own open.
  await expect
    .poll(
      async () => (await readTriageThread(thread.conversationId)).triageState,
    )
    .toBe("open");
  await page.reload();
  return waitForLandmark(threadRegion(page, thread.candidateName));
}

async function openSubmit(
  page: Page,
  region: Locator,
  thread: TriageFixtureThread,
  fixture: TriageFixture,
): Promise<Locator> {
  await decisionsRegion(region)
    .getByRole("button", { exact: true, name: triage.actions.submit })
    .click();
  const dialog = page.getByRole("dialog", {
    exact: true,
    name: message(submitCopy.title, {
      candidate: thread.candidateName,
      company: fixture.companyName,
    }),
  });
  await expect(dialog).toBeVisible();
  return dialog;
}

function noteField(dialog: Locator): Locator {
  return dialog.getByRole("textbox", {
    exact: true,
    name: submitCopy.noteLabel,
  });
}

function submitButton(dialog: Locator): Locator {
  return dialog.getByRole("button", { exact: true, name: submitCopy.confirm });
}

function cardPreview(dialog: Locator): Locator {
  return dialog.getByRole("region", {
    exact: true,
    name: submitCopy.card.title,
  });
}

const cardCopy = submitCopy.card;
// Visible synthetic squares, so screenshots show where each image sits.
const photoImage = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAT0lEQVR42u3PQQkAAAgEsItqEbsY1Qi+hcEKLNXzWgQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQELgvbGdFa+7rfTwAAAABJRU5ErkJggg==",
  "base64",
);
const logoImage = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAKklEQVR42mN4UaFBU8QwasGoBaMWjFowasGoBaMWjFowasGoBaMWDBULADlpIFtxnwoRAAAAAElFTkSuQmCC",
  "base64",
);

/**
 * Card images load the exact addresses Slack is given. The synthetic hosts
 * are answered here, so no browser request leaves the machine.
 */
async function serveCardImages(
  page: Page,
  failing: readonly string[] = [],
): Promise<void> {
  await page.route("https://*.example.test/**", (route) =>
    failing.includes(route.request().url())
      ? route.fulfill({ status: 404 })
      : route.fulfill({
          body: route.request().url().startsWith("https://logos.")
            ? logoImage
            : photoImage,
          contentType: "image/png",
        }),
  );
}

/** Saves the card and thread preview beside the run's results and attaches it. */
async function captureDialog(
  dialog: Locator,
  testInfo: TestInfo,
  name: string,
): Promise<void> {
  const path = testInfo.outputPath(`slack-preview-${name}.png`);
  const page = dialog.page();
  const viewport = page.viewportSize();
  // The phone sheet scrolls; a tall viewport of the same width keeps the
  // whole card and thread in one picture without changing the layout width.
  if (viewport !== null && viewport.width < 768) {
    await page.setViewportSize({ height: 2400, width: viewport.width });
  }
  await cardPreview(dialog).screenshot({ animations: "disabled", path });
  if (viewport !== null) await page.setViewportSize(viewport);
  await testInfo.attach(`slack-preview-${name}`, {
    contentType: "image/png",
    path,
  });
}

function noProfileSentence(): string {
  return submitCopy.noProfile;
}

async function waitForJob(
  conversationId: string,
  matches: (job: TriageNoteDraftJob) => boolean,
): Promise<TriageNoteDraftJob> {
  let found: TriageNoteDraftJob | null = null;
  await expect
    .poll(async () => {
      const job = await readLatestNoteDraftJob(conversationId);
      found = job !== null && matches(job) ? job : null;
      return found !== null;
    })
    .toBe(true);
  if (found === null) throw new Error("Note draft job missing");
  return found;
}

async function auditDialog(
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

test.describe("Triage submit", () => {
  let fixture: TriageFixture;

  test.beforeEach(async ({ syntheticSession }) => {
    fixture = await createTriageFixture(syntheticSession.ids.memberId);
  });

  test("flows S1–S7 and S9: drafts, regenerates, refuses an ungrounded draft and holds the submission", async ({
    member,
    page,
    syntheticSession,
  }) => {
    test.slow();
    await page.setViewportSize({ height: 900, width: 1440 });
    const { interested } = fixture.threads;
    await seedProfileSnapshot(
      interested.personId,
      interested.candidateName,
      "Senior SDR at Plaid",
    );
    const linkedinHandle = `submit-${interested.personId.slice(0, 8)}`;
    await seedPersonLinkedIn(interested.personId, linkedinHandle);
    await setRoleClientReview(fixture.roleId, false);
    const before = await readSubmitFacts(interested.conversationId);
    const handNote =
      "Jordan built Plaid's outbound team and wants a founding seat.";

    await withSubmissionNotePromptActive(async () => {
      const region = await openThread(page, interested);
      const dialog = await openSubmit(page, region, interested, fixture);
      await expect(dialog).toHaveAccessibleDescription(
        message(submitCopy.description, { first: firstName(interested) }),
      );

      // S1: TS39, the first draft is asked for on open and Submit waits.
      const firstJob = await waitForJob(
        interested.conversationId,
        (job) => job.triggerKind === "first_draft",
      );
      const note = noteField(dialog);
      await expect(note).toHaveAttribute("readonly", "");
      await expect(note).toHaveAttribute(
        "placeholder",
        message(submitCopy.notePlaceholder, { first: firstName(interested) }),
      );
      await expect(submitButton(dialog)).toBeDisabled();
      await expect(submitButton(dialog)).toHaveAccessibleDescription(
        submitCopy.waiting,
      );

      // S2: TS40, the draft arrives on the next poll with its grounded line.
      const firstDraftText =
        "## Relevant experience\n- Jordan ran outbound at Plaid.\n\n## Candidate interest\n- Asked for times next week.";
      const firstDraftId = await completeMessageDraftAsWorker(
        firstJob.jobId,
        firstDraftText,
      );
      await expect(note).toHaveValue(firstDraftText, {
        timeout: draftPollTimeout,
      });
      const preview = cardPreview(dialog);
      await expect(
        preview.getByText("Relevant experience", { exact: true }),
      ).toBeVisible();
      await expect(
        preview.getByText("Candidate interest", { exact: true }),
      ).toBeVisible();
      await expect(
        dialog.getByText(submitCopy.groundedIn, { exact: true }),
      ).toBeVisible();
      await expect(submitButton(dialog)).toBeEnabled();
      await expect(submitButton(dialog)).toHaveAccessibleDescription(
        submitCopy.recordedNow,
      );

      // S3: what goes with it.
      await dialog
        .getByRole("button", { exact: true, name: submitCopy.included.title })
        .click();
      const threadPrefix = submitCopy.included.thread.split("{count")[0] ?? "";
      const count = before.threadMessageCount;
      const threadToggle = dialog.getByRole("button", {
        name: new RegExp(
          `^${escapeRegExp(threadPrefix)}${count} messages?$`,
          "u",
        ),
      });
      await expect(threadToggle).toBeVisible();
      await expect(
        dialog.getByText(
          new RegExp(
            `^${escapeRegExp(
              message(submitCopy.included.linkedin, { url: "" }),
            )}.*${escapeRegExp(`linkedin.com/in/${linkedinHandle}`)}$`,
            "u",
          ),
        ),
      ).toBeVisible();
      await expect(
        dialog.getByText(submitCopy.clientReviewOff, { exact: true }),
      ).toBeVisible();
      await threadToggle.click();
      await expect(
        dialog.getByText(submitCopy.included.heldBack, { exact: true }).first(),
      ).toBeVisible();

      // S4: TS41, the complaint is recorded against the draft it replaces.
      await dialog
        .getByRole("button", { exact: true, name: submitCopy.regenerate })
        .click();
      const complaints = dialog.getByRole("group", {
        exact: true,
        name: submitCopy.regeneratePanel.complaintsLabel,
      });
      await complaints
        .getByRole("checkbox", {
          exact: true,
          name: submitCopy.regeneratePanel.complaints.too_generic,
        })
        .click();
      const wanted = "Lead with the quota history.";
      await dialog
        .getByRole("textbox", {
          exact: true,
          name: submitCopy.regeneratePanel.wantedLabel,
        })
        .fill(wanted);
      await dialog
        .getByRole("button", {
          exact: true,
          name: submitCopy.regeneratePanel.confirm,
        })
        .click();
      await expect(complaints).toBeHidden();
      const regenerateJob = await waitForJob(
        interested.conversationId,
        (job) => job.triggerKind === "regenerate",
      );
      expect(regenerateJob.previousDraftId).toBe(firstDraftId);
      expect(
        await readDraftRegenerateFeedback(interested.conversationId),
      ).toEqual([
        {
          actorMemberId: syntheticSession.ids.memberId,
          complaints: ["too_generic"],
          draftKind: "submission_note",
          reasonCode: "too_generic",
          reasonText: null,
          sourceDraftId: firstDraftId,
          wantedInstead: wanted,
        },
      ]);

      // S6: the grounding check withheld the new draft; the old note stands.
      await failMessageDraftAsWorker(
        regenerateJob.jobId,
        "draft_grounding_refused",
      );
      await expect(
        dialog.getByText(submitCopy.groundingRefused, { exact: true }),
      ).toBeVisible({ timeout: draftPollTimeout });
      await expect(note).toHaveValue(firstDraftText);

      // S5: Write it myself empties the note and keeps it editable.
      await dialog
        .getByRole("button", { exact: true, name: submitCopy.writeItMyself })
        .click();
      await expect(note).toHaveValue("");
      await expect(note).toBeFocused();
      await note.fill(handNote);

      // S7 and S9: the dialog closes on the answer and the thread is held.
      await submitButton(dialog).click();
      await expect(dialog).toBeHidden();
      await expect(
        region.getByText(
          withAnyDate(triage.banners.submitted, { name: member.displayName }),
        ),
      ).toBeVisible();
      await expect(
        decisionsRegion(region).getByText(
          withAnyDate(triage.actions.closed.submitted, {
            name: member.displayName,
          }),
        ),
      ).toBeVisible();
      await region
        .getByRole("button", { exact: true, name: triage.banners.viewNote })
        .click();
      await expect(
        page
          .getByRole("dialog", { exact: true, name: triage.banners.noteTitle })
          .getByText(handNote, { exact: true }),
      ).toBeVisible();
      await page.keyboard.press("Escape");
    });

    const submissions = await readTriageSubmissions(interested.conversationId);
    expect(submissions).toHaveLength(1);
    expect(submissions[0]).toMatchObject({
      noteText: handNote,
      reviewMode: "bypassed",
      sourceDraftId: null,
      status: "awaiting_delivery",
      submittedByMemberId: syntheticSession.ids.memberId,
      transcriptMessageCount: before.threadMessageCount,
    });
    expect(submissions[0]?.linkedinUrlSnapshot).toContain(
      `linkedin.com/in/${linkedinHandle}`,
    );
    expect(await readTriageThread(interested.conversationId)).toMatchObject({
      lastActorMemberId: syntheticSession.ids.memberId,
      triageState: "handled",
    });
    // Submitting holds the intro for the client; the candidacy does not move.
    expect(
      (await readSubmitFacts(interested.conversationId)).pipelineState,
    ).toBe(before.pipelineState);
  });

  test("decision 1 and flow S10: with no stored profile the note is written by hand, and a later reply leaves Submit off", async ({
    page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    const { needsLabel } = fixture.threads;
    const region = await openThread(page, needsLabel);
    const dialog = await openSubmit(page, region, needsLabel, fixture);

    await expect(
      dialog.getByText(noProfileSentence(), { exact: true }),
    ).toBeVisible();
    await expect(
      dialog.getByRole("button", { exact: true, name: submitCopy.tryAgain }),
    ).toHaveCount(0);
    expect(await readLatestNoteDraftJob(needsLabel.conversationId)).toBeNull();
    const note = noteField(dialog);
    await expect(note).toBeEditable();
    await expect(submitButton(dialog)).toBeDisabled();
    await dialog
      .getByRole("button", { exact: true, name: submitCopy.included.title })
      .click();
    await expect(
      dialog
        .getByRole("listitem")
        .getByText(submitCopy.included.noLinkedin, { exact: true }),
    ).toBeVisible();
    await expect(
      dialog.getByText(submitCopy.clientReviewOff, { exact: true }),
    ).toHaveCount(0);

    await note.fill("Casey asked about the team and is open to a call.");
    await submitButton(dialog).click();
    await expect(dialog).toBeHidden();
    await expect
      .poll(async () =>
        (await readTriageSubmissions(needsLabel.conversationId)).map(
          (submission) => [submission.status, submission.reviewMode],
        ),
      )
      .toEqual([["awaiting_delivery", "required"]]);

    await recordFollowUpReply(
      needsLabel.conversationId,
      "One more question about the role.",
    );
    await page.goto(`/triage?thread=${needsLabel.conversationId}`);
    const reopened = await waitForLandmark(
      threadRegion(page, needsLabel.candidateName),
    );
    const submit = decisionsRegion(reopened).getByRole("button", {
      exact: true,
      name: triage.actions.submit,
    });
    await expect(submit).toBeDisabled();
    await expect(submit).toHaveAccessibleDescription(
      triage.actions.reason.submission_in_flight,
    );
  });

  test("previews the Slack card and its thread, and removes the logo for this submission only", async ({
    page,
  }, testInfo) => {
    test.slow();
    await page.setViewportSize({ height: 900, width: 1280 });
    const { interested } = fixture.threads;
    const visuals = await seedProfileSnapshotWithVisuals(
      interested.personId,
      interested.candidateName,
      "Founding Enterprise SDR @ Campfire · ex-Ramp",
      {
        employerLogoUrl: `https://logos.example.test/${interested.personId}.png`,
        employerName: "Campfire Synthetic",
        photoUrl: `https://photos.example.test/${interested.personId}.png`,
      },
    );
    await seedOutboundEmail(
      interested.conversationId,
      '<html><body><p>Hi Jordan,</p><p>I lead talent at a synthetic startup.<br>Open to a <a href="https://example.test/role">quick chat</a>?</p><p>Sam</p></body></html>',
      3,
    );
    await recordFollowUpReply(
      interested.conversationId,
      "Thursday works.\n\nOn Mon, Sam wrote:\n> Hi Jordan,\n> Open to a quick chat?",
    );
    await serveCardImages(page);
    const region = await openThread(page, interested);
    const dialog = await openSubmit(page, region, interested, fixture);
    const preview = cardPreview(dialog);

    const photo = preview.getByRole("img", {
      exact: true,
      name: message(cardCopy.photoAlt, { name: interested.candidateName }),
    });
    const logo = preview.getByRole("img", {
      exact: true,
      name: message(cardCopy.logoAlt, { employer: visuals.employerName }),
    });
    await expect(photo).toHaveAttribute("src", visuals.photoUrl);
    await expect(logo).toHaveAttribute("src", visuals.employerLogoUrl);
    await expect(
      preview.getByText(visuals.employerName, { exact: true }),
    ).toBeVisible();
    await expect(
      preview.getByText("Founding Enterprise SDR @ Campfire · ex-Ramp", {
        exact: false,
      }),
    ).toBeVisible();
    await expect(
      preview.getByRole("button", { exact: true, name: "Approve intro" }),
    ).toBeDisabled();
    await expect(
      preview.getByRole("button", { exact: true, name: "Pass" }),
    ).toBeDisabled();
    // The synthetic hosts cannot be asked from the server, so the preview
    // says so rather than promising Slack will load them.
    await expect(
      preview.getByText(cardCopy.imagesUnverified, { exact: true }),
    ).toBeVisible();

    // The thread, as the readable version-3 formatter posts it: provider HTML
    // laid out as text with inert links, and quoted history left out.
    const thread = preview.getByRole("region", {
      name: /in the card.s thread$/u,
    });
    await expect(
      thread.getByText(
        new RegExp(
          `^Email thread with ${escapeRegExp(interested.candidateName)}, as of `,
          "u",
        ),
      ),
    ).toBeVisible();
    await expect(
      thread.getByText(/quick chat \(https:\/\/example\.test\/role\)/u),
    ).toBeVisible();
    await expect(thread.getByText(/<p>/u)).toHaveCount(0);
    await expect(thread.getByText(/^Thursday works\./u)).toBeVisible();
    await expect(thread.getByText(/> Open to a quick chat\?/u)).toHaveCount(0);
    await expect(preview.getByRole("img")).toHaveCount(2);

    // Candidate text in the note stays inert: it is drawn, never parsed.
    await dialog
      .getByRole("button", { exact: true, name: submitCopy.writeItMyself })
      .click();
    const typed =
      '## Background\n- <img src=x onerror="alert(1)"> & ran outbound\n## Green flags\n- Asked for times';
    await noteField(dialog).fill(typed);
    await expect(
      preview.getByText("Background", { exact: true }),
    ).toBeVisible();
    await expect(
      preview.getByText("Green flags", { exact: true }),
    ).toBeVisible();
    await expect(
      preview.getByText('<img src=x onerror="alert(1)"> & ran outbound', {
        exact: false,
      }),
    ).toBeVisible();
    await expect(preview.getByRole("img")).toHaveCount(2);

    await auditDialog(page, testInfo, "submit-card-preview-desktop");
    await captureDialog(dialog, testInfo, "logo-shown-thread-1280");

    // Remove, undo from the keyboard, then remove again.
    const remove = preview.getByRole("button", {
      exact: true,
      name: cardCopy.removeLogo,
    });
    await remove.click();
    await expect(logo).toHaveCount(0);
    await expect(
      preview.getByText(
        message(cardCopy.logoRemoved, { employer: visuals.employerName }),
        { exact: true },
      ),
    ).toBeVisible();
    await captureDialog(dialog, testInfo, "logo-removed-1280");
    const keep = preview.getByRole("button", {
      exact: true,
      name: cardCopy.keepLogo,
    });
    await keep.focus();
    await page.keyboard.press("Enter");
    await expect(logo).toBeVisible();

    await page.setViewportSize({ height: 844, width: 390 });
    await expect(photo).toBeVisible();
    await auditDialog(page, testInfo, "submit-card-preview-narrow");
    await captureDialog(dialog, testInfo, "logo-shown-thread-390");
    await remove.focus();
    await page.keyboard.press("Space");
    await expect(logo).toHaveCount(0);
    await captureDialog(dialog, testInfo, "logo-removed-390");

    await submitButton(dialog).click();
    await expect(dialog).toBeHidden();
    await expect
      .poll(() =>
        readCardLogoState(interested.conversationId, visuals.providerCompanyId),
      )
      .toEqual({ logoUrl: visuals.employerLogoUrl, removals: [true] });
  });

  test("previews the card Slack gets when an image does not load, and keeps the layout", async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ height: 900, width: 1280 });
    const { interested } = fixture.threads;
    const visuals = await seedProfileSnapshotWithVisuals(
      interested.personId,
      interested.candidateName,
      "Founding Enterprise SDR @ Campfire · ex-Ramp",
      {
        employerLogoUrl: `https://logos.example.test/${interested.personId}.png`,
        employerName: "Campfire Synthetic",
        photoUrl: `https://photos.example.test/${interested.personId}.png`,
      },
    );
    await serveCardImages(page, [visuals.employerLogoUrl]);
    const region = await openThread(page, interested);
    const dialog = await openSubmit(page, region, interested, fixture);
    const preview = cardPreview(dialog);

    // Slack refuses a card whose image does not load, and delivery sends it
    // again without the photo and the logo: that is the card drawn here.
    await expect(
      preview.getByText(cardCopy.imagesDropped, { exact: true }),
    ).toBeVisible();
    await expect(preview.getByRole("img")).toHaveCount(0);
    await expect(
      preview.getByText(visuals.employerName, { exact: true }),
    ).toBeVisible();
    await expect(noteField(dialog)).toHaveAttribute("aria-busy", "true");
    // Audit readable loading text at the faded midpoint if an opacity
    // animation is reintroduced, rather than sampling a lucky bright frame.
    await noteField(dialog).evaluate((element) => {
      for (const animation of element.getAnimations()) {
        const duration = animation.effect?.getTiming().duration;
        if (typeof duration === "number") {
          animation.pause();
          animation.currentTime = duration / 2;
        }
      }
    });
    await auditDialog(page, testInfo, "submit-card-preview-image-failed");
    await testInfo.attach("submit-loading-contrast-light", {
      body: await dialog.screenshot(),
      contentType: "image/png",
    });
    await page.emulateMedia({ colorScheme: "dark" });
    await auditDialog(page, testInfo, "submit-card-preview-image-failed-dark");
    await testInfo.attach("submit-loading-contrast-dark", {
      body: await dialog.screenshot(),
      contentType: "image/png",
    });
    await page.emulateMedia({ colorScheme: "light" });
    await captureDialog(dialog, testInfo, "image-failed-1280");
    await page.setViewportSize({ height: 844, width: 390 });
    await expect(
      preview.getByText(cardCopy.imagesDropped, { exact: true }),
    ).toBeVisible();
    await captureDialog(dialog, testInfo, "image-failed-390");
    await page.setViewportSize({ height: 900, width: 1280 });

    // Removing the logo that failed brings the photo back.
    await preview
      .getByRole("button", { exact: true, name: cardCopy.removeLogo })
      .click();
    await expect(
      preview.getByRole("img", {
        exact: true,
        name: message(cardCopy.photoAlt, { name: interested.candidateName }),
      }),
    ).toBeVisible();
    await expect(preview.getByText(cardCopy.imagesDropped)).toHaveCount(0);

    await dialog
      .getByRole("button", { exact: true, name: submitCopy.writeItMyself })
      .click();
    await noteField(dialog).fill("Sent without the logo that failed.");
    await submitButton(dialog).click();
    await expect(dialog).toBeHidden();
    await expect
      .poll(() =>
        readCardLogoState(interested.conversationId, visuals.providerCompanyId),
      )
      .toEqual({ logoUrl: visuals.employerLogoUrl, removals: [true] });
  });

  test("flow S8: a conflict keeps the note, names the Member and reloads to continue", async ({
    page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    const other = await createOtherTriageMember("Avery Stone");
    try {
      const { interested } = fixture.threads;
      const region = await openThread(page, interested);
      const dialog = await openSubmit(page, region, interested, fixture);
      await expect(
        dialog.getByText(noProfileSentence(), { exact: true }),
      ).toBeVisible();
      await tagThreadAsOtherMember(other, interested.conversationId);

      const note = noteField(dialog);
      await note.fill("Kept through the conflict");
      await submitButton(dialog).click();
      await expect(
        dialog.getByText(
          message(triage.decisions.conflict, { name: other.displayName }),
          { exact: true },
        ),
      ).toBeVisible();
      await expect(note).toHaveValue("Kept through the conflict");
      await expect(submitButton(dialog)).toBeDisabled();
      expect(await readTriageSubmissions(interested.conversationId)).toEqual(
        [],
      );

      await dialog
        .getByRole("button", { exact: true, name: triage.actions.reload })
        .click();
      await expect(submitButton(dialog)).toBeEnabled();
      await submitButton(dialog).click();
      await expect(dialog).toBeHidden();
      await expect
        .poll(
          async () =>
            (await readTriageSubmissions(interested.conversationId)).length,
        )
        .toBe(1);
    } finally {
      await removeOtherTriageMember(other);
    }
  });

  test("passes axe with the Submit dialog open at every width", async ({
    page,
  }, testInfo) => {
    test.slow();
    const { interested } = fixture.threads;
    for (const viewport of [
      { height: 900, width: 1440 },
      { height: 1000, width: 768 },
      { height: 844, width: 390 },
    ]) {
      await page.setViewportSize(viewport);
      const region = await openThread(page, interested);
      const dialog = await openSubmit(page, region, interested, fixture);
      await expect(
        dialog.getByText(noProfileSentence(), { exact: true }),
      ).toBeVisible();
      await dialog
        .getByRole("button", { exact: true, name: submitCopy.included.title })
        .click();
      await auditDialog(page, testInfo, `triage-submit-${viewport.width}-axe`);
      if (viewport.width < 768) {
        // Below 768px the dialog is a full-screen sheet with a close control.
        const box = await dialog.boundingBox();
        expect(box?.x).toBe(0);
        expect(box?.width ?? 0).toBeGreaterThanOrEqual(viewport.width - 16);
        await dialog
          .getByRole("button", {
            exact: true,
            name: englishMessages.Product.Common.close,
          })
          .click();
      } else {
        await dialog
          .getByRole("button", { exact: true, name: triage.decisions.cancel })
          .click();
      }
      await expect(dialog).toBeHidden();
    }
  });
});
