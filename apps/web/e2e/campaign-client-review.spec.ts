import {
  expect,
  type Locator,
  type Page,
  type Request,
  type Response,
} from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import {
  createOutreachFixture,
  readCampaignControlFootprint,
  readCampaignSendingProgress,
  readCurrentSequenceSteps,
  readSequenceVersions,
} from "./outreach-fixture";
import { sequenceCard } from "./outreach-page";
import { startSyntheticCampaignControlWorker } from "./campaign-control-worker-fixture";
import {
  createMembersFixture,
  seedMemberSendingEnrollments,
} from "./outreach-members-fixture";

const sequence = englishMessages.Product.Outreach.sequence;
const launch = englishMessages.Product.Outreach.sending.launch;
const progress = englishMessages.Product.Outreach.sending.progress;

/**
 * Dirty Save + Resume is two serial Server Actions, each with a streamed page
 * response. Wait for both response headers, not merely the modal closing after
 * Save. Next can cancel a page stream after consuming its action result, so
 * stream completion is not an action-success oracle. The following exact UI
 * and protected-state assertions, not HTTP 200 alone, prove business success.
 * Metadata deliberately excludes URLs, headers, bodies and action identifiers.
 */
async function confirmCompoundResume(
  page: Page,
  confirmation: Locator,
): Promise<void> {
  const pathname = new URL(page.url()).pathname;
  const startedAt = Date.now();
  const requests = new Map<
    Request,
    {
      phase: "requested" | "headers" | "complete" | "failed";
      method: string;
      status: number | null;
      durationMs: number;
    }
  >();
  let resolveCompletion: () => void;
  let rejectCompletion: (error: Error) => void;
  const completion = new Promise<void>((resolve, reject) => {
    resolveCompletion = resolve;
    rejectCompletion = reject;
  });
  const timer = setTimeout(() => {
    rejectCompletion(
      new Error("Compound campaign Server Actions did not respond within 30s"),
    );
  }, 30_000);
  function onRequest(request: Request): void {
    if (
      request.method() !== "POST" ||
      new URL(request.url()).pathname !== pathname ||
      request.headers()["next-action"] === undefined
    )
      return;
    requests.set(request, {
      phase: "requested",
      method: request.method(),
      status: null,
      durationMs: Date.now() - startedAt,
    });
  }
  function onResponse(response: Response): void {
    const metadata = requests.get(response.request());
    if (metadata === undefined) return;
    metadata.phase = "headers";
    metadata.status = response.status();
    metadata.durationMs = Date.now() - startedAt;
    if (
      requests.size >= 2 &&
      Array.from(requests.values()).every((value) => value.status !== null)
    )
      resolveCompletion();
  }
  function onRequestFinished(request: Request): void {
    const metadata = requests.get(request);
    if (metadata === undefined) return;
    metadata.phase = "complete";
    metadata.durationMs = Date.now() - startedAt;
  }
  function onRequestFailed(request: Request): void {
    const metadata = requests.get(request);
    if (metadata === undefined) return;
    metadata.phase = "failed";
    metadata.durationMs = Date.now() - startedAt;
    if (metadata.status === null)
      rejectCompletion(new Error("Compound campaign request failed"));
  }
  page.on("request", onRequest);
  page.on("response", onResponse);
  page.on("requestfinished", onRequestFinished);
  page.on("requestfailed", onRequestFailed);
  try {
    await Promise.all([completion, confirmation.click()]);
    expect(Array.from(requests.values())).toHaveLength(2);
    expect(Array.from(requests.values(), (value) => value.status)).toEqual([
      200, 200,
    ]);
  } finally {
    clearTimeout(timer);
    page.off("request", onRequest);
    page.off("response", onResponse);
    page.off("requestfinished", onRequestFinished);
    page.off("requestfailed", onRequestFailed);
    for (const metadata of requests.values()) {
      if (metadata.phase !== "complete" && metadata.phase !== "failed")
        metadata.durationMs = Date.now() - startedAt;
    }
    await test.info().attach("synthetic-compound-action-phases", {
      contentType: "application/json",
      body: Buffer.from(JSON.stringify(Array.from(requests.values()))),
    });
  }
}

/**
 * PRD V1-OUT-28 and V1-OUT-12, against real rows.
 *
 * The case this file exists for is the middle one: a CPL ticks, edits one word,
 * and the Launch card's gate shuts again without anybody having cleared
 * anything. That is the attestation being a pointer rather than a boolean, and
 * it is the only way to see it end to end.
 *
 * Everything is asserted inside a landmark. The tick and the Launch card's gate
 * row carry the same words, so a page-wide match would be a strict-mode
 * violation rather than a flake worth retrying.
 */
test.describe("client-reviewing a sequence, and pausing to edit it", () => {
  const review = sequence.review;
  const retick = sequence.retick;
  const editor = sequence.editor;

  function reviewForm(page: Page): Locator {
    return page.getByRole("form", { exact: true, name: review.formLabel });
  }

  function tick(page: Page): Locator {
    return reviewForm(page).getByRole("checkbox", {
      exact: true,
      name: review.checkboxLabel,
    });
  }

  /** The Launch card's gate rows, reached by their own fieldset legend. */
  function clientReviewGate(page: Page): Locator {
    return page
      .getByRole("group", { exact: true, name: launch.gatesLegend })
      .getByRole("checkbox", { exact: true, name: launch.gates.clientReview });
  }

  function sequenceEditor(page: Page): Locator {
    return page.getByRole("form", { exact: true, name: editor.formLabel });
  }

  async function expectPendingPause(page: Page): Promise<void> {
    await expect(
      page.getByText(launch.paused.pendingTitle, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(launch.paused.pendingDescription, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(launch.paused.confirmedTitle, { exact: true }),
    ).toHaveCount(0);
  }

  async function expectPendingResume(page: Page): Promise<void> {
    await expect(
      page.getByText(launch.liveProgressDescription, { exact: true }),
    ).toBeVisible();
    const sendingProgress = page.getByRole("region", {
      name: progress.title,
      exact: true,
    });
    await expect(sendingProgress).toContainText(
      `${progress.steps.update} · ${progress.transitionStates.pending}`,
    );
    await expect(
      sendingProgress.getByText(progress.states.live, { exact: true }),
    ).toHaveCount(0);
  }

  function stepCard(scope: Locator, position: number): Locator {
    return scope.getByRole("region", {
      exact: true,
      name: `Step ${String(position)}`,
    });
  }

  test("ticks a version, and an edit shuts the gate with nothing clearing it", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createOutreachFixture(
      "published",
      syntheticSession.ids.memberId,
      { approveRoleBrain: true },
    );
    const response = await page.goto(`/roles/${fixture.roleId}/outreach`);
    expect(response?.status()).toBe(200);

    await expect(reviewForm(page)).toHaveCount(1);
    await expect(tick(page)).not.toBeChecked();
    await expect(clientReviewGate(page)).not.toBeChecked();
    await expect(reviewForm(page)).toContainText(review.notReviewed);

    // SC17 -> SC18. The gate the CPL came here to open.
    await tick(page).click();
    await expect(tick(page)).toBeChecked();
    await expect(clientReviewGate(page)).toBeChecked();

    // One word, saved. Nothing below touches the review columns.
    await stepCard(sequenceEditor(page), 1)
      .getByRole("textbox", { name: editor.bodyLabel })
      .fill("Hi {first_name}, Warp is hiring two senior SDRs.");
    await sequenceEditor(page)
      .getByRole("button", { name: editor.save })
      .click();
    await expect(sequenceEditor(page).getByRole("status")).toContainText(
      "Saved as version",
    );

    await expect(tick(page)).not.toBeChecked();
    await expect(clientReviewGate(page)).not.toBeChecked();
    await expect(reviewForm(page)).toContainText(
      /The client reviewed version \d+\./u,
    );

    // SC19. The re-tick is shown what changed before it is allowed to happen.
    await tick(page).click();
    const dialog = page.getByRole("dialog", {
      exact: true,
      name: retick.title,
    });
    await expect(dialog).toHaveCount(1);
    await expect(stepCard(dialog, 1)).toContainText("two senior SDRs");
    await expect(stepCard(dialog, 1)).toContainText("one senior SDR");
    await expect(dialog.getByText(retick.guidance)).toBeVisible();

    await expectNoAccessibilityViolations({
      attachmentName: "campaign-retick-dialog-axe-results",
      page,
      testInfo,
    });

    await dialog.getByRole("button", { name: retick.confirm }).click();
    await expect(dialog).toHaveCount(0);
    await expect(tick(page)).toBeChecked();
    await expect(clientReviewGate(page)).toBeChecked();
  });

  // V1-OUT-12: a recorded pause opens editing but is not provider confirmation.
  test("pauses a live campaign to edit it, and resumes carrying the re-tick", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createOutreachFixture(
      "live",
      syntheticSession.ids.memberId,
      { approveRoleBrain: true },
    );
    const before = await readCampaignControlFootprint(fixture.roleId);
    expect(before).toMatchObject({
      status: "launched",
      controlRequests: 0,
      controlOutboxEvents: 0,
      transitions: [],
    });
    expect(before.providers).toHaveLength(1);
    await page.goto(`/roles/${fixture.roleId}/outreach`);

    // A live card opens collapsed, and SC5's one action is inside it.
    await page
      .getByRole("button", { exact: true, name: sequence.toggle })
      .click();
    const pause = sequenceCard(page).getByRole("button", {
      exact: true,
      name: sequence.live.pause,
    });
    await expect(pause).toHaveCount(1);
    await pause.click();
    await expectPendingPause(page);
    await page.reload();
    await expectPendingPause(page);
    const paused = await readCampaignControlFootprint(fixture.roleId);
    expect(paused).toEqual({
      ...before,
      status: "paused",
      controlOutboxEvents: 1,
      providers: before.providers.map((provider) => ({
        ...provider,
        desiredGeneration: provider.desiredGeneration + 1,
        desiredState: "paused",
      })),
      transitions: [
        {
          kind: "pause",
          state: "pending",
          step: "pause",
          generation: before.providers[0]!.desiredGeneration + 1,
        },
      ],
    });

    const pausedAlert = page.getByText(sequence.paused.alertDescription);
    await expect(pausedAlert).toHaveCount(1);
    await expect(pausedAlert).toBeVisible();
    await expect(sequenceEditor(page)).toHaveCount(1);
    // A paused campaign's attestation is fixed to the version that launched,
    // so the tick is not offered beside the resume that carries it.
    await expect(reviewForm(page)).toHaveCount(0);

    await expectNoAccessibilityViolations({
      attachmentName: "campaign-paused-card-axe-results",
      page,
      testInfo,
    });

    await stepCard(sequenceEditor(page), 1)
      .getByRole("textbox", { name: editor.bodyLabel })
      .fill("Hi {first_name}, Warp is hiring two senior SDRs.");
    const versionsBefore = await readSequenceVersions(fixture.roleId);
    const copyBefore = await readCurrentSequenceSteps(fixture.roleId);
    await sequenceEditor(page)
      .getByRole("button", { name: sequence.resume.saveAndResume })
      .click();

    const dialog = page.getByRole("dialog", {
      name: retick.title,
      exact: true,
    });
    await expect(stepCard(dialog, 1)).toContainText("two senior SDRs");
    await expect(stepCard(dialog, 1)).toContainText("one senior SDR");
    await expect(dialog).toContainText(retick.resumeGuidance);
    expect(await readSequenceVersions(fixture.roleId)).toEqual(versionsBefore);
    expect(await readCurrentSequenceSteps(fixture.roleId)).toEqual(copyBefore);
    await expectNoAccessibilityViolations({
      attachmentName: "campaign-resume-diff-axe-results",
      page,
      testInfo,
    });

    await dialog
      .getByRole("button", { name: retick.cancel, exact: true })
      .click();
    await expect(dialog).toHaveCount(0);
    const resume = sequenceEditor(page).getByRole("button", {
      name: sequence.resume.saveAndResume,
      exact: true,
    });
    await expect(resume).toBeFocused();
    expect(await readSequenceVersions(fixture.roleId)).toEqual(versionsBefore);
    expect(await readCurrentSequenceSteps(fixture.roleId)).toEqual(copyBefore);
    await expect(pausedAlert).toBeVisible();
    expect(await readCampaignControlFootprint(fixture.roleId)).toEqual(paused);
    await resume.press("Enter");
    await confirmCompoundResume(
      page,
      dialog.getByRole("button", { name: retick.resumeConfirm, exact: true }),
    );

    // The read-only card confirms the stored save and resume request only.
    // No provider worker runs in this suite to update or activate its copy.
    await expect(
      sequenceCard(page).getByRole("button", {
        exact: true,
        name: sequence.live.pause,
      }),
    ).toHaveCount(1);
    // The Launch card is back in its recorded-launch shape, without gate rows.
    await expect(clientReviewGate(page)).toHaveCount(0);
    expect(await readSequenceVersions(fixture.roleId)).toHaveLength(
      versionsBefore.length + 1,
    );
    expect((await readCurrentSequenceSteps(fixture.roleId))[0]?.body).toContain(
      "two senior SDRs",
    );
    await expectPendingResume(page);
    await page.reload();
    await expectPendingResume(page);
    await page
      .getByRole("button", { name: sequence.toggle, exact: true })
      .click();
    await expect(
      sequenceCard(page).getByRole("button", {
        name: sequence.live.pause,
        exact: true,
      }),
    ).toBeVisible();
    await expect(sequenceEditor(page)).toHaveCount(0);
    await expect(sequenceCard(page)).toContainText("two senior SDRs");
    const resumed = await readCampaignControlFootprint(fixture.roleId);
    expect(resumed.currentVersionId).not.toBe(before.currentVersionId);
    expect(resumed).toEqual({
      ...before,
      currentVersionId: resumed.currentVersionId,
      launchedVersionId: resumed.currentVersionId,
      clientReviewedVersionId: resumed.currentVersionId,
      controlOutboxEvents: 2,
      providers: before.providers.map((provider) => ({
        ...provider,
        desiredGeneration: provider.desiredGeneration + 2,
      })),
      transitions: [
        ...paused.transitions,
        {
          kind: "resume",
          state: "pending",
          step: "update",
          generation: before.providers[0]!.desiredGeneration + 2,
        },
      ],
    });
  });

  test("compares against reviewed copy after a save-only edit, and refuses a conflicting confirmed save", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createOutreachFixture(
      "live",
      syntheticSession.ids.memberId,
      { approveRoleBrain: true },
    );
    const route = `/roles/${fixture.roleId}/outreach`;
    await page.goto(route);
    await page
      .getByRole("button", { exact: true, name: sequence.toggle })
      .click();
    await sequenceCard(page)
      .getByRole("button", { exact: true, name: sequence.live.pause })
      .click();
    await expectPendingPause(page);
    await stepCard(sequenceEditor(page), 1)
      .getByRole("textbox", { name: editor.bodyLabel })
      .fill("Hi {first_name}, the saved-only intermediate copy.");
    await sequenceEditor(page)
      .getByRole("button", { name: sequence.resume.saveOnly, exact: true })
      .click();
    await expect(sequenceEditor(page).getByRole("status")).toContainText(
      "Saved as version",
    );
    await stepCard(sequenceEditor(page), 1)
      .getByRole("textbox", { name: editor.bodyLabel })
      .fill("Hi {first_name}, the proposed final copy.");
    await sequenceEditor(page)
      .getByRole("button", { name: sequence.resume.saveAndResume, exact: true })
      .click();
    const dialog = page.getByRole("dialog", {
      name: retick.title,
      exact: true,
    });
    await expect(stepCard(dialog, 1)).toContainText("one senior SDR");
    await expect(stepCard(dialog, 1)).toContainText("proposed final copy");
    await expect(dialog).not.toContainText("saved-only intermediate copy");

    // A second real editor moves the stored pointer while the first dialog
    // stays pinned to its original lock and proposed payload.
    const concurrent = await page.context().newPage();
    try {
      await concurrent.goto(route);
      await stepCard(sequenceEditor(concurrent), 1)
        .getByRole("textbox", { name: editor.bodyLabel })
        .fill("Hi {first_name}, the concurrent writer's copy.");
      await sequenceEditor(concurrent)
        .getByRole("button", { name: sequence.resume.saveOnly, exact: true })
        .click();
      await expect(
        sequenceEditor(concurrent).getByRole("status"),
      ).toContainText("Saved as version");
    } finally {
      await concurrent.close();
    }
    const versionsBeforeConfirm = await readSequenceVersions(fixture.roleId);
    const controlBeforeConfirm = await readCampaignControlFootprint(
      fixture.roleId,
    );
    await dialog
      .getByRole("button", { name: retick.resumeConfirm, exact: true })
      .click();
    await expect(dialog).toHaveCount(0);
    await expect(sequenceEditor(page).getByRole("alert")).toContainText(
      "saved",
    );
    await expect(
      page.getByText(sequence.paused.alertDescription),
    ).toBeVisible();
    expect(await readSequenceVersions(fixture.roleId)).toEqual(
      versionsBeforeConfirm,
    );
    expect(await readCampaignControlFootprint(fixture.roleId)).toEqual(
      controlBeforeConfirm,
    );
    expect((await readCurrentSequenceSteps(fixture.roleId))[0]?.body).toContain(
      "concurrent writer",
    );
    await page.reload();
    await expectPendingPause(page);
    await expect(
      stepCard(sequenceEditor(page), 1).getByRole("textbox", {
        name: editor.bodyLabel,
      }),
    ).toContainText("concurrent writer");
    expect(await readSequenceVersions(fixture.roleId)).toEqual(
      versionsBeforeConfirm,
    );
  });

  for (const { rapidResume, blankSubject } of [
    { rapidResume: false, blankSubject: false },
    { rapidResume: true, blankSubject: false },
    { rapidResume: false, blankSubject: true },
  ]) {
    test(`confirms the same campaign through the production worker after ${rapidResume ? "rapid Resume over lost Pause readback" : "lost Pause readback recovery"}${blankSubject ? " with a blank first subject" : ""}`, async ({
      page,
      syntheticSession,
    }, testInfo) => {
      // Ambiguous provider effects retain their real 120-second database lease.
      // Browser clock advances polling only; it must not bypass that fence.
      testInfo.setTimeout(240_000);
      const memberName = "Synthetic worker campaign member";
      const fixture = await createMembersFixture(
        syntheticSession.ids.memberId,
        [{ name: memberName, status: "enrolled" }],
        { launched: true },
      );
      await seedMemberSendingEnrollments(fixture.roleId, [
        { membershipId: fixture.membershipIds[0]!, state: "active" },
      ]);
      const worker = await startSyntheticCampaignControlWorker(
        fixture.roleId,
        syntheticSession.ids.memberId,
      );
      try {
        await page.clock.install();
        await page.goto(`/roles/${fixture.roleId}/outreach`);
        const members = page.getByRole("region", {
          name: englishMessages.Product.Outreach.members.title,
          exact: true,
        });
        const memberRow = members.getByRole("row", {
          name: new RegExp(memberName, "u"),
        });
        await page
          .getByRole("button", { name: sequence.toggle, exact: true })
          .click();
        await sequenceCard(page)
          .getByRole("button", { name: sequence.live.pause, exact: true })
          .click();
        await expectPendingPause(page);
        await expect(memberRow).toContainText(
          "Paused with the campaign. Continues when the Role campaign resumes.",
        );
        const lost = await worker.run("pause", true);
        expect(lost.result.outcome).toBe("retry");
        expect(lost.calls.filter((call) => call === "pause")).toHaveLength(1);
        const immediate = await worker.run("pause");
        expect(immediate.result.outcome).toBe("retry");
        expect(immediate.calls).toEqual(lost.calls);
        await page.clock.runFor(60_000);
        await expectPendingPause(page);
        if (!rapidResume) {
          await expect
            .poll(() => worker.recoveryReady(), {
              timeout: 150_000,
              intervals: [1000, 5000],
            })
            .toBe(true);
          const recovered = await worker.run("pause");
          expect(recovered.result.outcome).toBe("complete");
          expect(
            recovered.calls.filter((call) => call === "pause"),
          ).toHaveLength(1);
          await page.clock.runFor(60_000);
          await expect(
            page.getByText(launch.paused.confirmedTitle, { exact: true }),
          ).toBeVisible();
          await page.reload();
          await expect(
            page.getByText(launch.paused.confirmedTitle, { exact: true }),
          ).toBeVisible();
        }
        const proposed =
          "Hi {first_name}, the same campaign has reviewed worker-confirmed copy.";
        await stepCard(sequenceEditor(page), 1)
          .getByRole("textbox", { name: editor.bodyLabel })
          .fill(proposed);
        if (blankSubject) {
          await stepCard(sequenceEditor(page), 1)
            .getByLabel(editor.subjectLabel)
            .fill("");
        }
        await sequenceEditor(page)
          .getByRole("button", {
            name: sequence.resume.saveAndResume,
            exact: true,
          })
          .click();
        const dialog = page.getByRole("dialog", {
          name: retick.title,
          exact: true,
        });
        await expect(dialog).toContainText("reviewed worker-confirmed copy");
        await confirmCompoundResume(
          page,
          dialog.getByRole("button", {
            name: retick.resumeConfirm,
            exact: true,
          }),
        );
        await expectPendingResume(page);
        if (rapidResume) {
          await expect
            .poll(() => worker.recoveryReady(), {
              timeout: 150_000,
              intervals: [1000, 5000],
            })
            .toBe(true);
          const stale = await worker.recover();
          expect(stale.result).toEqual({
            visited: 1,
            resolved: 1,
            retired: 0,
            operatorRequired: 0,
            unavailable: 0,
          });
          expect(stale.calls.filter((call) => call === "pause")).toHaveLength(
            1,
          );
        }
        let resumed = await worker.run("resume");
        // A production delivery visits at most four controls. Continue through
        // one real subsequent delivery when that bounded pass asks for retry.
        if (resumed.result.outcome === "retry")
          resumed = await worker.run("resume");
        expect(resumed.result.outcome).toBe("complete");
        expect(
          resumed.calls.filter((call) => call === "activate"),
        ).toHaveLength(1);
        const replayed = await worker.run("resume");
        expect(replayed.result.outcome).toBe("complete");
        expect(replayed.calls).toEqual(resumed.calls);
        const confirmedProgress = await readCampaignSendingProgress({
          actorMemberId: syntheticSession.ids.memberId,
          actorAuthUserId: syntheticSession.ids.authUserId,
          roleId: fixture.roleId,
        });
        expect(confirmedProgress.providerCampaigns).toHaveLength(1);
        expect(confirmedProgress.providerCampaigns[0]).toMatchObject({
          launchState: { kind: "known", value: "live" },
          currentEvidence: {
            generation: true,
            serializedVersion: true,
            authorizationWindow: true,
          },
          authorization: { state: { kind: "known", value: "confirmed" } },
        });
        const providerCopy = await worker.copy();
        expect(providerCopy).toHaveLength(2);
        if (blankSubject) expect(providerCopy[0]?.subject).toBe("");
        expect(providerCopy[0]?.subject).toBe(
          (await readCurrentSequenceSteps(fixture.roleId))[0]?.subject,
        );
        expect(providerCopy[0]?.body).toContain(
          "the same campaign has reviewed worker-confirmed copy.",
        );
        expect(providerCopy[1]?.subject).toBe("");
        for (const step of providerCopy)
          expect(step.body).toContain(
            `<p>Priya Nair<br />Talent Partner @ ${fixture.companyName}</p>`,
          );
        await page.clock.runFor(60_000);
        const sendingProgress = page.getByRole("region", {
          name: progress.title,
          exact: true,
        });
        await expect(
          sendingProgress.getByText(progress.states.live, { exact: true }),
        ).toHaveCount(2);
        const footprint = await readCampaignControlFootprint(fixture.roleId);
        expect(footprint.providers).toHaveLength(1);
        expect(footprint.providers[0]).toMatchObject({
          desiredGeneration: 3,
          observedGeneration: 3,
          desiredState: "active",
          observedState: "active",
          serializedVersionId: footprint.currentVersionId,
        });
        expect(footprint.clientReviewedVersionId).toBe(
          footprint.currentVersionId,
        );
        expect(footprint.launchedVersionId).toBe(footprint.currentVersionId);
        await expect(
          members.getByRole("row", { name: new RegExp(memberName, "u") }),
        ).toContainText("In sequence");
        await expect(memberRow).not.toContainText("Paused with the campaign.");
        await page.reload();
        await expect(
          sendingProgress.getByText(progress.states.live, { exact: true }),
        ).toHaveCount(2);
        await expect(
          members.getByRole("row", { name: new RegExp(memberName, "u") }),
        ).toContainText("In sequence");
        expect(await readCampaignControlFootprint(fixture.roleId)).toEqual(
          footprint,
        );
        await testInfo.attach(
          `synthetic-production-worker-${rapidResume ? "rapid-resume" : "readback-recovery"}`,
          {
            body: await sendingProgress.screenshot({ animations: "disabled" }),
            contentType: "image/png",
          },
        );
      } finally {
        await worker.dispose();
      }
    });
  }

  for (const scenario of [
    { name: "adds a final step", initialCount: 2, finalCount: 3, secondDay: 4 },
    {
      name: "removes the old final step",
      initialCount: 3,
      finalCount: 2,
      secondDay: 4,
    },
    {
      name: "moves the remaining follow-up to day seven",
      initialCount: 2,
      finalCount: 2,
      secondDay: 7,
    },
  ] as const) {
    test(`preserves sent history and replans the same Member when Resume ${scenario.name}`, async ({
      page,
      syntheticSession,
    }, testInfo) => {
      const memberName = "Synthetic edited follow-up member";
      const originalSteps = [
        {
          body: "<p>Original first message for {first_name}.</p>",
          dayOffset: 0,
          subject: "Synthetic sequence",
        },
        {
          body: "<p>Original second message.</p>",
          dayOffset: 4,
          subject: null,
        },
        ...(scenario.initialCount === 3
          ? [
              {
                body: "<p>Original final message.</p>",
                dayOffset: 8,
                subject: null,
              },
            ]
          : []),
      ];
      const fixture = await createMembersFixture(
        syntheticSession.ids.memberId,
        [{ name: memberName, status: "enrolled" }],
        { launched: true, sequenceSteps: originalSteps },
      );
      await seedMemberSendingEnrollments(fixture.roleId, [
        { membershipId: fixture.membershipIds[0]!, state: "active" },
      ]);
      const worker = await startSyntheticCampaignControlWorker(
        fixture.roleId,
        syntheticSession.ids.memberId,
      );
      try {
        await worker.prepareHistory();
        const original = await worker.historySnapshot();
        const firstSend = await worker.send(1);
        await page.clock.install();
        await page.goto(`/roles/${fixture.roleId}/outreach`);
        const members = page.getByRole("region", {
          name: englishMessages.Product.Outreach.members.title,
          exact: true,
        });
        const row = members.getByRole("row", {
          name: new RegExp(memberName, "u"),
        });
        await expect(row).toContainText(
          `Step 1 of ${String(scenario.initialCount)}`,
        );
        const firstHistory = (await worker.historySnapshot()).messages;
        expect(firstHistory).toHaveLength(1);
        expect(firstHistory[0]).toMatchObject({
          versionId: original.originalVersionId,
          body: firstSend.body,
          subject: firstSend.subject,
        });
        await page
          .getByRole("button", { name: sequence.toggle, exact: true })
          .click();
        await sequenceCard(page)
          .getByRole("button", { name: sequence.live.pause, exact: true })
          .click();
        await expectPendingPause(page);
        expect((await worker.run("pause")).result.outcome).toBe("complete");
        await page.clock.runFor(60_000);
        await expect(
          page.getByText(launch.paused.confirmedTitle, { exact: true }),
        ).toBeVisible();
        await stepCard(sequenceEditor(page), 1)
          .getByRole("textbox", { name: editor.bodyLabel })
          .fill(
            "Edited first message, which must never replace the message already sent.",
          );
        await stepCard(sequenceEditor(page), 1)
          .getByLabel(editor.subjectLabel)
          .fill("Edited subject for future enrollments");
        await stepCard(sequenceEditor(page), 2)
          .getByRole("textbox", { name: editor.bodyLabel })
          .fill("Reviewed replacement second message.");
        await stepCard(sequenceEditor(page), 2)
          .getByLabel(editor.dayLabel)
          .fill(String(scenario.secondDay));
        if (scenario.finalCount === 3) {
          await sequenceEditor(page)
            .getByRole("button", { name: editor.addStep, exact: true })
            .click();
          await stepCard(sequenceEditor(page), 3)
            .getByRole("textbox", { name: editor.bodyLabel })
            .fill("Reviewed additional final message.");
          await stepCard(sequenceEditor(page), 3)
            .getByLabel(editor.dayLabel)
            .fill("8");
        } else if (scenario.initialCount === 3) {
          await stepCard(sequenceEditor(page), 3)
            .getByRole("button", { name: editor.removeStep, exact: true })
            .click();
        }
        await sequenceEditor(page)
          .getByRole("button", {
            name: sequence.resume.saveAndResume,
            exact: true,
          })
          .click();
        const dialog = page.getByRole("dialog", {
          name: retick.title,
          exact: true,
        });
        await expect(dialog).toContainText(
          "Reviewed replacement second message.",
        );
        await confirmCompoundResume(
          page,
          dialog.getByRole("button", {
            name: retick.resumeConfirm,
            exact: true,
          }),
        );
        await expectPendingResume(page);
        let resumed = await worker.run("resume");
        if (resumed.result.outcome === "retry")
          resumed = await worker.run("resume");
        expect(resumed.result.outcome).toBe("complete");
        const replayed = await worker.run("resume");
        expect(replayed.result.outcome).toBe("complete");
        expect(replayed.calls).toEqual(resumed.calls);
        const confirmedProgress = await readCampaignSendingProgress({
          actorMemberId: syntheticSession.ids.memberId,
          actorAuthUserId: syntheticSession.ids.authUserId,
          roleId: fixture.roleId,
        });
        expect(confirmedProgress.providerCampaigns).toHaveLength(1);
        expect(confirmedProgress.providerCampaigns[0]).toMatchObject({
          launchState: { kind: "known", value: "live" },
          currentEvidence: {
            generation: true,
            serializedVersion: true,
            authorizationWindow: true,
          },
          authorization: { state: { kind: "known", value: "confirmed" } },
        });
        const revised = await worker.historySnapshot();
        expect(revised.originalVersionId).toBe(original.originalVersionId);
        expect(revised.membershipVersionId).toBe(original.membershipVersionId);
        expect(revised.currentVersionId).not.toBe(original.currentVersionId);
        expect(revised.messages).toEqual(firstHistory);
        expect(revised.enrollmentStatus).toBe("active");
        expect(revised.steps).toHaveLength(scenario.finalCount);
        expect(revised.steps.map((step) => step.versionId)).toEqual(
          Array.from(
            { length: scenario.finalCount },
            () => revised.currentVersionId,
          ),
        );
        expect(revised.steps[0]?.sentAt).not.toBeNull();
        expect(revised.steps[0]?.scheduledFor).toBeNull();
        expect(revised.steps[1]?.dayOffset).toBe(scenario.secondDay);
        // The frozen fixture policy permits every day from midnight. Offsets
        // are calendar days from the proven first-send day, not exact elapsed
        // hours after that message or a fresh clock starting at Resume.
        expect(revised.firstSentPolicyDay).not.toBeNull();
        const expectedDay = new Date(
          `${revised.firstSentPolicyDay!}T00:00:00.000Z`,
        );
        expectedDay.setUTCDate(expectedDay.getUTCDate() + scenario.secondDay);
        expect(revised.steps[1]?.scheduledPolicyDay).toBe(
          expectedDay.toISOString().slice(0, 10),
        );
        expect(revised.steps[1]?.scheduledLocalTime).toBe("00:00");
        if (scenario.secondDay === 7)
          expect(revised.steps[1]?.scheduledPolicyDay).not.toBe(
            original.steps[1]?.scheduledPolicyDay,
          );
        const copy = await worker.copy();
        expect(copy).toHaveLength(scenario.finalCount);
        expect(copy[1]?.body).toContain("Reviewed replacement second message.");
        for (const step of copy)
          expect(step.body).toContain(
            `<p>Priya Nair<br />Talent Partner @ ${fixture.companyName}</p>`,
          );
        await page.clock.runFor(60_000);
        await expect(row).toContainText(
          `Step 1 of ${String(scenario.finalCount)}`,
        );
        await page.reload();
        await expect(row).toContainText(
          `Step 1 of ${String(scenario.finalCount)}`,
        );
        // These are synthetic physical-send observations, not a claim that a
        // real transport waited four/seven days. The projection above checks
        // the real future due date against the already-proven first send.
        const secondSend = await worker.send(2);
        expect(secondSend.subject).toBe(`Re: ${firstSend.subject}`);
        await page.clock.runFor(60_000);
        const afterSecond = await worker.historySnapshot();
        expect(afterSecond.messages[0]).toEqual(firstHistory[0]);
        expect(afterSecond.messages[1]).toMatchObject({
          versionId: revised.currentVersionId,
          body: secondSend.body,
          subject: secondSend.subject,
        });
        if (scenario.finalCount === 3) {
          expect(afterSecond.enrollmentStatus).toBe("active");
          expect(afterSecond.membershipStatus).toBe("enrolled");
          await expect(row).toContainText("Step 2 of 3");
          await expect(row).not.toContainText("Completed · no response");
          await page.reload();
          await expect(row).toContainText("Step 2 of 3");
          const finalSend = await worker.send(3);
          expect((await worker.historySnapshot()).messages[2]).toMatchObject({
            versionId: revised.currentVersionId,
            body: finalSend.body,
            subject: finalSend.subject,
          });
          await page.clock.runFor(60_000);
        }
        const completed = await worker.historySnapshot();
        expect(completed.enrollmentStatus).toBe("completed_no_response");
        expect(completed.membershipStatus).toBe("completed");
        expect(completed.messages).toHaveLength(scenario.finalCount);
        expect(completed.messages[0]).toEqual(firstHistory[0]);
        await expect(row).toContainText("Completed · no response");
        await page.reload();
        await expect(row).toContainText("Completed · no response");
        expect(await worker.historySnapshot()).toEqual(completed);
        await testInfo.attach(
          `synthetic-edited-follow-ups-${String(scenario.initialCount)}-${String(scenario.finalCount)}-day-${String(scenario.secondDay)}`,
          {
            body: await members.screenshot({ animations: "disabled" }),
            contentType: "image/png",
          },
        );
      } finally {
        await worker.dispose();
      }
    });
  }
});
