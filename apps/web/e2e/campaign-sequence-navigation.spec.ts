import { expect } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { test } from "./authenticated-test";
import {
  createOutreachFixture,
  readCurrentSequenceSteps,
} from "./outreach-fixture";
import { chooseManualPath } from "./outreach-page";

const editor = englishMessages.Product.Outreach.sequence.editor;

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
  const overview = page.locator(`a[href="${overviewPath}"]`);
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
  await page.locator(`a[href="${outreachPath}"]`).click();
  await chooseManualPath(page);
  await expect(subject).toHaveValue(originalSubject);
  expect(await readCurrentSequenceSteps(fixture.roleId)).toEqual(storedBefore);

  await overview.click();
  await expect(page).toHaveURL(new RegExp(`${overviewPath}$`));
  await expect(
    page.getByRole("dialog", { name: editor.leave.title }),
  ).toHaveCount(0);
});
