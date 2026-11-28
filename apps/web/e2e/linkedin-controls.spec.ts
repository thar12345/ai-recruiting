import messages from "../messages/en.json";
import { test, expect } from "./authenticated-test";
import { expectNoAccessibilityViolations } from "./accessibility";
import { waitForLandmark } from "./landmarks";
import {
  claimLinkedInControlExecutions,
  createLinkedInControlsFixture,
  readLinkedInControlFootprint,
  readLinkedInResumeReceipts,
  recordLinkedInControlStep,
  stopSyntheticLinkedInMember,
} from "./linkedin-controls-fixture";
import { createLinkedInMembersFixture } from "./linkedin-members-fixture";
import { readCampaignExecutionState } from "./outreach-fixture";
const copy = messages.Product.Outreach.linkedinControls;
const members = messages.Product.Outreach.members;
const linkedin = messages.Product.Outreach.linkedin;

test("pauses LinkedIn independently and distinguishes local stop from uncertain delivery", async ({
  page,
  syntheticSession,
}, testInfo) => {
  const fixture = await createLinkedInControlsFixture(
    syntheticSession.ids.memberId,
  );
  const before = await readLinkedInControlFootprint(fixture.roleId);
  const email = await readCampaignExecutionState(fixture.roleId);
  expect(
    before.members.find((row) => row.membership_id === fixture.membershipIds[1])
      ?.possible_dispatch,
  ).toBe(true);
  expect(
    before.members.find((row) => row.membership_id === fixture.membershipIds[0])
      ?.possible_dispatch,
  ).toBe(false);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 320, height: 960 });
  await page.goto(`/roles/${fixture.roleId}/outreach`);
  const card = await waitForLandmark(
    page.getByRole("region", { name: members.title, exact: true }),
  );
  const local = card.getByRole("row").filter({ hasText: fixture.names[0] });
  await local
    .getByRole("button", { name: copy.stopTrigger, exact: true })
    .click();
  const localDialog = page.getByRole("dialog", {
    name: copy.stopTitle.replace("{name}", fixture.names[0]),
    exact: true,
  });
  await expect(localDialog).toBeVisible();
  await expectNoAccessibilityViolations({
    page,
    testInfo,
    attachmentName: "linkedin-local-stop-phone-dialog-axe",
  });
  await localDialog
    .getByRole("button", { name: copy.stopConfirm, exact: true })
    .click();
  await expect(localDialog).toHaveCount(0);
  await expect(
    local.getByText(members.linkedin.holds.stopped, { exact: true }),
  ).toBeVisible();
  const uncertain = card.getByRole("row").filter({ hasText: fixture.names[1] });
  await uncertain
    .getByRole("button", { name: copy.stopTrigger, exact: true })
    .click();
  const uncertainDialog = page.getByRole("dialog", {
    name: copy.stopTitle.replace("{name}", fixture.names[1]),
    exact: true,
  });
  await uncertainDialog
    .getByRole("button", { name: copy.stopConfirm, exact: true })
    .click();
  await expect(uncertainDialog).toHaveCount(0);
  await expect(
    uncertain.getByText(copy.stopRequested, { exact: true }),
  ).toBeVisible();
  await expect(uncertain.getByRole("button")).toHaveCount(0);
  await page.getByRole("tab", { name: linkedin.tab, exact: true }).click();
  await page
    .getByRole("button", { name: copy.pauseTrigger, exact: true })
    .click();
  const pause = page.getByRole("dialog", {
    name: copy.pauseTitle,
    exact: true,
  });
  await pause
    .getByRole("button", { name: copy.pauseConfirm, exact: true })
    .click();
  await expect(pause).toHaveCount(0);
  await expect(
    page.getByText(copy.pauseRequested, { exact: true }),
  ).toBeVisible();
  const after = await readLinkedInControlFootprint(fixture.roleId);
  expect(after.activation?.enabled).toBe(false);
  expect(after.activation?.pause_kind).toBe("manual_pause");
  expect(Number(after.activation?.generation)).toBe(
    Number(before.activation?.generation) + 1,
  );
  expect(
    after.members.find((row) => row.membership_id === fixture.membershipIds[0]),
  ).toMatchObject({
    status: "stopped",
    reserved: false,
    possible_dispatch: false,
  });
  expect(
    after.members.find((row) => row.membership_id === fixture.membershipIds[1]),
  ).toMatchObject({
    status: "stopping",
    reserved: true,
    possible_dispatch: true,
  });
  const pins = (rows: typeof after.members) =>
    rows.map((row) => ({
      membershipId: row.membership_id,
      versionId: row.version_id,
      contextId: row.sender_context_id,
      accountId: row.sender_account_id,
    }));
  expect(pins(after.members)).toEqual(pins(before.members));
  expect(after.intents).toEqual(
    expect.arrayContaining([
      { kind: "local_stop", target_type: "local_enrollment" },
      { kind: "stop", target_type: "participation" },
      { kind: "pause", target_type: "stage" },
    ]),
  );
  expect(await readCampaignExecutionState(fixture.roleId)).toEqual(email);
  await page.reload();
  await expect(
    uncertain.getByText(copy.stopRequested, { exact: true }),
  ).toBeVisible();
  await expect(uncertain.getByRole("button")).toHaveCount(0);
  await page.getByRole("tab", { name: linkedin.tab, exact: true }).click();
  // Base UI keeps the outgoing channel panel mounted for a moment, so scope to
  // the active LinkedIn panel rather than the whole page.
  await expect(
    page
      .getByLabel(linkedin.tab, { exact: true })
      .getByText(copy.pauseRequested, { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: copy.pauseTrigger, exact: true }),
  ).toHaveCount(0);
  expect(await readLinkedInControlFootprint(fixture.roleId)).toEqual(after);
  for (const width of [320, 1440]) {
    await page.setViewportSize({ width, height: 960 });
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <=
          document.documentElement.clientWidth,
      ),
    ).toBe(true);
    await expectNoAccessibilityViolations({
      page,
      testInfo,
      attachmentName: `linkedin-controls-${width}-axe`,
    });
    await card.scrollIntoViewIfNeeded();
    await testInfo.attach(`linkedin-controls-${width}`, {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  }
});

test("refuses a stale LinkedIn stop confirmation after another scoped stop commits", async ({
  page,
  syntheticSession,
}) => {
  const fixture = await createLinkedInControlsFixture(
    syntheticSession.ids.memberId,
  );
  await page.goto(`/roles/${fixture.roleId}/outreach`);
  const card = await waitForLandmark(
    page.getByRole("region", { name: members.title, exact: true }),
  );
  const row = card.getByRole("row").filter({ hasText: fixture.names[0] });
  await row
    .getByRole("button", { name: copy.stopTrigger, exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: copy.stopTitle.replace("{name}", fixture.names[0]),
    exact: true,
  });
  await stopSyntheticLinkedInMember(
    fixture.roleId,
    fixture.membershipIds[0]!,
    syntheticSession.ids.memberId,
  );
  const committed = await readLinkedInControlFootprint(fixture.roleId);
  await dialog
    .getByRole("button", { name: copy.stopConfirm, exact: true })
    .click();
  await expect(dialog.getByRole("alert")).toContainText(copy.errors.conflict);
  expect(await readLinkedInControlFootprint(fixture.roleId)).toEqual(committed);
  await dialog.getByRole("button", { name: copy.cancel, exact: true }).click();
  await page.reload();
  await expect(
    row.getByText(members.linkedin.holds.stopped, { exact: true }),
  ).toBeVisible();
  await expect(row.getByRole("button")).toHaveCount(0);
});

test("shows HeyReach control results truthfully and resumes only after explicit review", async ({
  page,
  syntheticSession,
}, testInfo) => {
  const fixture = await createLinkedInControlsFixture(
    syntheticSession.ids.memberId,
  );
  const email = await readCampaignExecutionState(fixture.roleId);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 320, height: 960 });
  await page.goto(`/roles/${fixture.roleId}/outreach`);
  const card = await waitForLandmark(
    page.getByRole("region", { name: members.title, exact: true }),
  );
  const uncertain = card.getByRole("row").filter({ hasText: fixture.names[1] });
  await uncertain
    .getByRole("button", { name: copy.stopTrigger, exact: true })
    .click();
  const stopDialog = page.getByRole("dialog", {
    name: copy.stopTitle.replace("{name}", fixture.names[1]),
    exact: true,
  });
  await stopDialog
    .getByRole("button", { name: copy.stopConfirm, exact: true })
    .click();
  await expect(stopDialog).toHaveCount(0);
  await page.getByRole("tab", { name: linkedin.tab, exact: true }).click();
  await page
    .getByRole("button", { name: copy.pauseTrigger, exact: true })
    .click();
  const pause = page.getByRole("dialog", {
    name: copy.pauseTitle,
    exact: true,
  });
  await pause
    .getByRole("button", { name: copy.pauseConfirm, exact: true })
    .click();
  await expect(pause).toHaveCount(0);
  const remote = page.getByRole("region", {
    name: copy.remote.title,
    exact: true,
  });
  // The pause intent is durable but not yet materialized into a HeyReach
  // execution, so Resume is refused until the processor prepares it.
  await expect(remote).toContainText(
    "1 HeyReach pause request is still being prepared.",
  );
  const resume = page.getByRole("button", {
    name: copy.resume.trigger,
    exact: true,
  });
  await expect(resume).toBeDisabled();
  await expect(resume).toHaveAccessibleDescription(copy.resume.blockedPending);

  const fences = await claimLinkedInControlExecutions(fixture.roleId);
  await recordLinkedInControlStep(fences.pause, "dispatching");
  await recordLinkedInControlStep(fences.pause, { kind: "acknowledged" });
  await recordLinkedInControlStep(fences.stop, "dispatching");
  await recordLinkedInControlStep(fences.stop, {
    kind: "unknown",
    reason: "mutation_unresolved",
  });
  const unknownText = copy.remote.progress.unknown.replace(
    "{reason}",
    copy.remote.unknownReasons.mutationUnresolved,
  );
  await page.reload();
  await page.getByRole("tab", { name: linkedin.tab, exact: true }).click();
  await expect(
    remote.getByText(
      copy.remote.stageStatus.replace(
        "{status}",
        copy.remote.progress.acknowledged,
      ),
      { exact: true },
    ),
  ).toBeVisible();
  await expect(
    remote.getByText(`1 candidate: ${unknownText}`, { exact: true }),
  ).toBeVisible();
  await expect(
    uncertain.getByText(
      copy.remote.enrollment.replace("{status}", unknownText),
      {
        exact: true,
      },
    ),
  ).toBeVisible();
  await expect(uncertain.getByRole("button")).toHaveCount(0);
  await expect(resume).toBeDisabled();
  await expect(resume).toHaveAccessibleDescription(copy.resume.blockedInFlight);

  await recordLinkedInControlStep(fences.pause, {
    kind: "readback",
    campaignStatus: "PAUSED",
    leadStatus: null,
    providerMemberId: null,
  });
  await page.reload();
  await page.getByRole("tab", { name: linkedin.tab, exact: true }).click();
  await expect(
    remote.getByText(
      copy.remote.stageStatus.replace(
        "{status}",
        copy.remote.progress.observedPaused,
      ),
      { exact: true },
    ),
  ).toBeVisible();
  await expect(resume).toBeEnabled();
  await resume.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", {
    name: copy.resume.title,
    exact: true,
  });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(copy.resume.description)).toBeVisible();
  await expect(
    dialog.getByText(copy.resume.notConfirmedPaused, { exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByText(`1 candidate: ${unknownText}`, { exact: true }),
  ).toBeVisible();
  const confirm = dialog.getByRole("button", {
    name: copy.resume.confirm,
    exact: true,
  });
  await expect(confirm).toBeDisabled();
  await expectNoAccessibilityViolations({
    page,
    testInfo,
    attachmentName: "linkedin-resume-phone-dialog-axe",
  });
  const reviewed = dialog.getByRole("checkbox", {
    name: copy.resume.confirmLabel,
    exact: true,
  });
  await reviewed.click();
  await expect(confirm).toBeEnabled();

  // The candidate's HeyReach state changes after the review: Resume must
  // refuse the stale review instead of resuming against it. A Finished lead
  // is an inactive readback, not proof that queued contact was cancelled.
  await recordLinkedInControlStep(fences.stop, {
    kind: "readback",
    campaignStatus: null,
    leadStatus: "Finished",
    providerMemberId: null,
  });
  const inactiveGroup = `1 candidate: ${copy.remote.progress.observedInactive}`;
  const beforeStale = await readLinkedInControlFootprint(fixture.roleId);
  await confirm.click();
  await expect(dialog.getByRole("alert")).toContainText(
    copy.resume.errors.reviewStale,
  );
  expect(await readLinkedInControlFootprint(fixture.roleId)).toEqual(
    beforeStale,
  );
  expect(await readLinkedInResumeReceipts(fixture.roleId)).toBe(0);
  await dialog
    .getByRole("button", { name: copy.resume.refresh, exact: true })
    .click();
  // The inactive stop is listed or summarized by the door; either way it is
  // shown as a count with its status, and nothing is unconfirmed any more.
  await expect(dialog.getByText(inactiveGroup, { exact: true })).toBeVisible();
  await expect(
    dialog.getByText(copy.resume.notConfirmedPaused, { exact: true }),
  ).toHaveCount(0);
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await expect(reviewed).not.toBeChecked();
  await expect(confirm).toBeDisabled();
  await reviewed.click();
  await confirm.click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByText(copy.resume.resumed, { exact: true }),
  ).toBeFocused();

  const after = await readLinkedInControlFootprint(fixture.roleId);
  expect(after.activation?.enabled).toBe(true);
  expect(after.activation?.pause_kind).toBeNull();
  expect(Number(after.activation?.generation)).toBe(
    Number(beforeStale.activation?.generation) + 1,
  );
  expect(after.members).toEqual(beforeStale.members);
  expect(
    after.members.find((row) => row.membership_id === fixture.membershipIds[1])
      ?.status,
  ).toBe("stopping");
  expect(after.intents).toEqual(beforeStale.intents);
  expect(await readLinkedInResumeReceipts(fixture.roleId)).toBe(1);
  expect(await readCampaignExecutionState(fixture.roleId)).toEqual(email);

  await page.reload();
  await page.getByRole("tab", { name: linkedin.tab, exact: true }).click();
  await expect(
    page.getByRole("button", { name: copy.pauseTrigger, exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: copy.resume.trigger, exact: true }),
  ).toHaveCount(0);
  await expect(remote.getByText(inactiveGroup, { exact: true })).toBeVisible();
  await expect(remote).not.toContainText(copy.remote.progress.requested);
  for (const width of [320, 1440]) {
    await page.setViewportSize({ width, height: 960 });
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <=
          document.documentElement.clientWidth,
      ),
    ).toBe(true);
    await expectNoAccessibilityViolations({
      page,
      testInfo,
      attachmentName: `linkedin-remote-controls-${width}-axe`,
    });
    await remote.scrollIntoViewIfNeeded();
    await testInfo.attach(`linkedin-remote-controls-${width}`, {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  }
});

test("starts LinkedIn outreach for a client-reviewed role after confirmation", async ({
  page,
  syntheticSession,
}, testInfo) => {
  const fixture = await createLinkedInMembersFixture(
    syntheticSession.ids.memberId,
    { activate: false },
  );
  expect(
    (await readLinkedInControlFootprint(fixture.roleId)).activation,
  ).toBeUndefined();
  await page.goto(`/roles/${fixture.roleId}/outreach`);
  await waitForLandmark(page.getByRole("main"));
  await page.getByRole("tab", { name: linkedin.tab, exact: true }).click();
  const panel = page.getByLabel(linkedin.tab, { exact: true });
  await expect(
    panel.getByText(copy.notActivated, { exact: true }),
  ).toBeVisible();
  await panel
    .getByRole("button", { name: copy.activate.trigger, exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: copy.activate.title });
  await expect(dialog).toBeVisible();
  await expectNoAccessibilityViolations({
    page,
    testInfo,
    attachmentName: "linkedin-activation-dialog-axe",
  });
  await dialog.getByRole("button", { name: copy.cancel, exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(
    (await readLinkedInControlFootprint(fixture.roleId)).activation,
  ).toBeUndefined();
  await panel
    .getByRole("button", { name: copy.activate.trigger, exact: true })
    .click();
  await page
    .getByRole("dialog", { name: copy.activate.title })
    .getByRole("button", { name: copy.activate.confirm, exact: true })
    .click();
  await expect(
    panel.getByRole("button", { name: copy.pauseTrigger, exact: true }),
  ).toBeVisible();
  expect(
    (await readLinkedInControlFootprint(fixture.roleId)).activation,
  ).toEqual({ enabled: true, generation: "1", pause_kind: null });
});
