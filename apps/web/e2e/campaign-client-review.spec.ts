import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import {
  createOutreachFixture,
  readCampaignControlFootprint,
  readCurrentSequenceSteps,
  readSequenceVersions,
} from "./outreach-fixture";
import { sequenceCard } from "./outreach-page";

const sequence = englishMessages.Product.Outreach.sequence;
const launch = englishMessages.Product.Outreach.sending.launch;
const progress = englishMessages.Product.Outreach.sending.progress;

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
    await dialog
      .getByRole("button", { name: retick.resumeConfirm, exact: true })
      .click();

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
});
