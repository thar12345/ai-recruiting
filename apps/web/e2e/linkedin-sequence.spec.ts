import type { Locator, Page } from "@playwright/test";
import englishMessages from "../messages/en.json";
import { expect, test } from "./authenticated-test";
import { expectNoAccessibilityViolations } from "./accessibility";
import { outreachTab, waitForLandmark } from "./landmarks";
import { createOutreachFixture } from "./outreach-fixture";
import {
  readLinkedInVersions,
  installSyntheticLinkedInSender,
} from "./linkedin-sequence-fixture";

const copy = englishMessages.Product.Outreach.linkedin;

async function openLinkedIn(page: Page, roleId: string): Promise<Locator> {
  await page.goto(`/roles/${roleId}/outreach`);
  const outreach = await waitForLandmark(outreachTab(page));
  await outreach.getByRole("tab", { name: copy.tab, exact: true }).click();
  const panel = await waitForLandmark(
    outreach.getByRole("tabpanel", { name: copy.tab, exact: true }),
  );
  await expect(
    panel.getByRole("heading", { name: copy.title, exact: true }),
  ).toBeVisible();
  return panel;
}

async function saveCopy(
  panel: Locator,
  roleId: string,
  note: string,
  message: string,
): Promise<void> {
  const previousCount = (await readLinkedInVersions(roleId)).length;
  await panel.getByRole("textbox", { name: copy.note, exact: true }).fill(note);
  await panel
    .getByRole("textbox", { name: copy.message, exact: true })
    .fill(message);
  await panel.getByRole("button", { name: copy.save, exact: true }).click();
  await expect
    .poll(async () => (await readLinkedInVersions(roleId)).length)
    .toBe(previousCount + 1);
}

test("LinkedIn authoring persists versions and restores historical copy", async ({
  page,
  syntheticSession,
}) => {
  const fixture = await createOutreachFixture(
    "warming",
    syntheticSession.ids.memberId,
    { approveRoleBrain: true },
  );
  let outreach = await openLinkedIn(page, fixture.roleId);
  await expect(
    outreach.getByText(copy.senderRequired, { exact: true }),
  ).toBeVisible();
  await saveCopy(
    outreach,
    fixture.roleId,
    "Hello {first_name}",
    "Would you like to discuss this role?",
  );
  outreach = await openLinkedIn(page, fixture.roleId);
  await expect(
    outreach.getByRole("textbox", { name: copy.note, exact: true }),
  ).toHaveValue("Hello {first_name}");
  await saveCopy(
    outreach,
    fixture.roleId,
    "A second invitation note",
    "A second recruiting message",
  );
  outreach = await openLinkedIn(page, fixture.roleId);
  await outreach
    .getByRole("button", { name: copy.history, exact: true })
    .click();
  const sheet = await waitForLandmark(
    page.getByRole("dialog", { name: copy.history, exact: true }),
  );
  const firstVersion = sheet.getByRole("article").filter({
    has: page.getByRole("heading", {
      name: copy.version.replace("{number}", "1"),
      exact: true,
    }),
  });
  await firstVersion
    .getByRole("button", { name: copy.restore, exact: true })
    .click();
  await firstVersion
    .getByRole("button", { name: copy.confirmRestore, exact: true })
    .click();
  await expect
    .poll(async () => (await readLinkedInVersions(fixture.roleId)).length)
    .toBe(3);
  const versions = await readLinkedInVersions(fixture.roleId);
  expect(versions).toHaveLength(3);
  expect(versions[2]?.connection_note).toBe(versions[0]?.connection_note);
  expect(versions[2]?.recruiting_message).toBe(versions[0]?.recruiting_message);
  expect(versions[2]?.restored_from_version_id).toBe(versions[0]?.id);
  outreach = await openLinkedIn(page, fixture.roleId);
  await expect(
    outreach.getByText(copy.needsReview, { exact: true }),
  ).toBeVisible();
});

test("LinkedIn invalid copy stays unsaved at phone width", async ({
  page,
  syntheticSession,
}, testInfo) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const fixture = await createOutreachFixture(
    "warming",
    syntheticSession.ids.memberId,
    { approveRoleBrain: true },
  );
  const outreach = await openLinkedIn(page, fixture.roleId);
  await outreach
    .getByRole("textbox", { name: copy.note, exact: true })
    .fill("Hello {sender_name}");
  await outreach
    .getByRole("textbox", { name: copy.message, exact: true })
    .fill("A recruiting message");
  await expect(
    outreach.getByRole("button", { name: copy.save, exact: true }),
  ).toBeDisabled();
  expect(await readLinkedInVersions(fixture.roleId)).toHaveLength(0);
  await outreach
    .getByRole("textbox", { name: copy.note, exact: true })
    .fill("Hello {first_name}");
  await expect(
    outreach.getByRole("button", { name: copy.save, exact: true }),
  ).toBeEnabled();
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
    attachmentName: "linkedin-authoring-phone-axe",
  });
  await testInfo.attach("linkedin-authoring-phone", {
    body: await page.screenshot({ fullPage: true }),
    contentType: "image/png",
  });
});

test("LinkedIn review pins saved copy and requires reattestation after editing", async ({
  page,
  syntheticSession,
}) => {
  const fixture = await createOutreachFixture(
    "warming",
    syntheticSession.ids.memberId,
    { approveRoleBrain: true },
  );
  let outreach = await openLinkedIn(page, fixture.roleId);
  await saveCopy(
    outreach,
    fixture.roleId,
    "Hello {first_name}",
    "Let's discuss {role_title}",
  );
  await installSyntheticLinkedInSender(fixture.roleId);
  outreach = await openLinkedIn(page, fixture.roleId);
  await outreach
    .getByRole("checkbox", { name: copy.attest, exact: true })
    .check();
  await outreach
    .getByRole("button", { name: copy.confirmReview, exact: true })
    .click();
  await expect(
    outreach.getByText(copy.reviewRecorded, { exact: true }),
  ).toBeVisible();
  outreach = await openLinkedIn(page, fixture.roleId);
  await expect(
    outreach.getByText(copy.reviewed, { exact: true }),
  ).toBeVisible();
  await saveCopy(
    outreach,
    fixture.roleId,
    "An updated invitation",
    "An updated recruiting message",
  );
  outreach = await openLinkedIn(page, fixture.roleId);
  await expect(
    outreach.getByText(copy.staleReview, { exact: true }),
  ).toBeVisible();
  await outreach
    .getByRole("checkbox", { name: copy.attest, exact: true })
    .check();
  await expect(
    outreach.getByText(copy.reviewDiff, { exact: true }),
  ).toBeVisible();
  await outreach
    .getByRole("button", { name: copy.confirmReview, exact: true })
    .click();
  await expect(
    outreach.getByText(copy.reviewRecorded, { exact: true }),
  ).toBeVisible();
});
