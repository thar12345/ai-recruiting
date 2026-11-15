import { expect, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { test } from "./authenticated-test";
import { roleOverview, waitForLandmark } from "./landmarks";
import {
  createOutreachFixture,
  readCurrentSequenceSteps,
} from "./outreach-fixture";
import { chooseManualPath } from "./outreach-page";

const editor = englishMessages.Product.Outreach.sequence.editor;
const role = englishMessages.Product.Role;

async function expectLoadedOverview(page: Page): Promise<void> {
  // A committed URL alone can also be the global error boundary. Require the
  // persisted Overview body and its usable Role navigation before proceeding.
  const overview = await waitForLandmark(roleOverview(page));
  await expect(
    overview.locator('#role-brain [data-slot="card-title"]'),
  ).toHaveText(role.overview.brain.title);
  await expect(
    page
      .getByRole("navigation", { name: role.header.tabsLabel, exact: true })
      .getByRole("link", { name: role.header.tabs.outreach, exact: true }),
  ).toBeVisible();
}

test.use({ viewport: { width: 390, height: 844 } });

test("dirty Role navigation preserves edits on Stay and leaves only after Discard", async ({
  page,
  syntheticSession,
}) => {
  const fixture = await createOutreachFixture(
    "warming",
    syntheticSession.ids.memberId,
    { approveRoleBrain: true },
  );
  const outreachPath = `/roles/${fixture.roleId}/outreach`;
  const overviewPath = `/roles/${fixture.roleId}`;
  const storedBefore = await readCurrentSequenceSteps(fixture.roleId);
  await page.goto(outreachPath);
  await chooseManualPath(page);
  const form = page.getByRole("form", { name: editor.formLabel, exact: true });
  const subject = form.getByRole("textbox", {
    name: editor.subjectLabel,
    exact: true,
  });
  const originalSubject = await subject.inputValue();
  await subject.fill("Unsaved navigation regression");
  const overview = page
    .getByRole("navigation", { name: role.header.tabsLabel, exact: true })
    .getByRole("link", { name: role.header.tabs.overview, exact: true });
  await overview.click();
  const dialog = page.getByRole("dialog", { name: editor.leave.title });
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`${outreachPath}$`));
  await dialog
    .getByRole("button", { name: editor.leave.stay, exact: true })
    .click();
  await expect(dialog).toHaveCount(0);
  await expect(subject).toHaveValue("Unsaved navigation regression");

  await overview.click();
  await dialog
    .getByRole("button", { name: editor.leave.discard, exact: true })
    .click();
  // Require the actual Next route transition; a dismissed dialog alone is not
  // evidence that the confirmed navigation happened.
  await expect(page).toHaveURL(new RegExp(`${overviewPath}$`));
  await expectLoadedOverview(page);
  await page
    .getByRole("navigation", { name: role.header.tabsLabel, exact: true })
    .getByRole("link", { name: role.header.tabs.outreach, exact: true })
    .click();
  await chooseManualPath(page);
  await expect(subject).toHaveValue(originalSubject);
  expect(await readCurrentSequenceSteps(fixture.roleId)).toEqual(storedBefore);

  await overview.click();
  await expect(page).toHaveURL(new RegExp(`${overviewPath}$`));
  await expectLoadedOverview(page);
  await expect(
    page.getByRole("dialog", { name: editor.leave.title }),
  ).toHaveCount(0);
});

test("browser Back and Forward retain unsaved copy and an incomplete offset", async ({
  page,
  syntheticSession,
}) => {
  const fixture = await createOutreachFixture(
    "warming",
    syntheticSession.ids.memberId,
    { approveRoleBrain: true },
  );
  const outreachPath = `/roles/${fixture.roleId}/outreach`;
  const overviewPath = `/roles/${fixture.roleId}`;
  const storedBefore = await readCurrentSequenceSteps(fixture.roleId);
  await page.goto(overviewPath);
  await expectLoadedOverview(page);
  // At this mobile viewport the SSR desktop sidebar disappears after the
  // shell hydrates. Wait before clicking Link: an unhydrated anchor would
  // create document history, which this in-memory contract cannot retain.
  await expect(page.locator('aside[data-slot="sidebar"]')).toHaveCount(0);
  const documentStartedAt = await page.evaluate(() => performance.timeOrigin);
  await page
    .getByRole("navigation", { name: role.header.tabsLabel, exact: true })
    .getByRole("link", { name: role.header.tabs.outreach, exact: true })
    .click();
  await chooseManualPath(page);
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(
    documentStartedAt,
  );
  const form = page.getByRole("form", { name: editor.formLabel, exact: true });
  const subject = form.getByRole("textbox", {
    name: editor.subjectLabel,
    exact: true,
  });
  const originalVersion = await form
    .locator('[name="currentVersionId"]')
    .inputValue();
  const originalLock = await form.locator('[name="lockVersion"]').inputValue();
  await subject.fill("History keeps this unsaved subject");
  await form
    .getByRole("textbox", { name: editor.bodyLabel, exact: true })
    .first()
    .fill("Keep this {unregistered_variable} for correction");
  await form.getByLabel(editor.dayLabel, { exact: true }).nth(1).fill("");
  for (let traversal = 0; traversal < 3; traversal++) {
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`${overviewPath}$`));
    await expectLoadedOverview(page);
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(
      documentStartedAt,
    );
    await page.goForward();
    await expect(page).toHaveURL(new RegExp(`${outreachPath}$`));
    await chooseManualPath(page);
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(
      documentStartedAt,
    );
    await expect(subject).toHaveValue("History keeps this unsaved subject");
    await expect(
      form
        .getByRole("textbox", { name: editor.bodyLabel, exact: true })
        .first(),
    ).toHaveText("Keep this {unregistered_variable} for correction");
    await expect(
      form.getByLabel(editor.dayLabel, { exact: true }).last(),
    ).toHaveValue("");
    await expect(form.locator('[name="currentVersionId"]')).toHaveValue(
      originalVersion,
    );
    await expect(form.locator('[name="lockVersion"]')).toHaveValue(
      originalLock,
    );
  }
  expect(await readCurrentSequenceSteps(fixture.roleId)).toEqual(storedBefore);
});
