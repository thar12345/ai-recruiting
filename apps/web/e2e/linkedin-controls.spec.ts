import messages from "../messages/en.json";
import { test, expect } from "./authenticated-test";
import { expectNoAccessibilityViolations } from "./accessibility";
import { waitForLandmark } from "./landmarks";
import {
  createLinkedInControlsFixture,
  readLinkedInControlFootprint,
  stopSyntheticLinkedInMember,
} from "./linkedin-controls-fixture";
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
