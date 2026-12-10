import { randomUUID } from "node:crypto";

import { expect, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { roleOverview, waitForLandmark, workspaceMain } from "./landmarks";
import { createOutreachFixture } from "./outreach-fixture";
import { readRoleArchiveFootprint } from "./role-archive-fixture";

const role = englishMessages.Product.Role;
const copy = role.overview.archive;

async function openOverview(page: Page, roleId: string) {
  await page.goto(`/roles/${roleId}`);
  return waitForLandmark(roleOverview(page));
}

test("archives a Role after confirmation, frees its mailboxes and renders it archived", async ({
  page,
  syntheticSession,
}, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const fixture = await createOutreachFixture(
    "ready",
    syntheticSession.ids.memberId,
    {
      approveRoleBrain: true,
      // No hyphen to break at and wider than the register at 320 px, so its
      // addresses stay inside the card only by wrapping within a word.
      sendingDomainName: `rolearchive${randomUUID().replaceAll("-", "")}careers.example`,
    },
  );
  const before = await readRoleArchiveFootprint(fixture.roleId);
  expect(before.roleStatus).toBe("active");
  expect(before.mailboxes.length).toBeGreaterThan(0);
  expect(before.mailboxes.every((mailbox) => !mailbox.released)).toBe(true);

  const overview = await openOverview(page, fixture.roleId);
  const archiveButton = overview.getByRole("button", {
    name: copy.action,
  });
  const companyBrainLink = overview.getByRole("link", {
    name: role.overview.companyBrain.view,
  });
  const brainBox = await companyBrainLink.boundingBox();
  const archiveBox = await archiveButton.boundingBox();
  expect(brainBox).not.toBeNull();
  expect(archiveBox).not.toBeNull();
  expect(archiveBox!.y).toBeGreaterThan(brainBox!.y);
  expect(Math.abs(archiveBox!.x - brainBox!.x)).toBeLessThan(
    brainBox!.width + archiveBox!.width,
  );

  await archiveButton.click();
  const dialog = page.getByRole("dialog", { name: copy.dialog.title });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(copy.dialog.description);
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await expectNoAccessibilityViolations({
      attachmentName: `archive-role-dialog-${width}-axe`,
      page,
      testInfo,
    });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    await testInfo.attach(`archive-role-dialog-${width}`, {
      body: await page.screenshot({ animations: "disabled" }),
      contentType: "image/png",
    });
  }
  await page.setViewportSize({ width: 1280, height: 1000 });

  await dialog.getByRole("button", { name: copy.dialog.cancel }).click();
  await expect(dialog).toHaveCount(0);
  await expect(archiveButton).toBeFocused();
  expect(await readRoleArchiveFootprint(fixture.roleId)).toEqual(before);

  await archiveButton.click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(archiveButton).toBeFocused();
  expect(await readRoleArchiveFootprint(fixture.roleId)).toEqual(before);

  await archiveButton.click();
  await dialog.getByRole("button", { name: copy.dialog.confirm }).click();
  const archivedBadge = workspaceMain(page).getByText(
    role.header.status.archived,
    { exact: true },
  );
  await expect(archivedBadge).toBeVisible();
  await expect(archiveButton).toHaveCount(0);
  await expect(dialog).toHaveCount(0);
  await expect(roleOverview(page)).toBeFocused();
  await expect(
    roleOverview(page).getByRole("status").filter({ hasText: copy.success }),
  ).toHaveCount(1);

  const after = await readRoleArchiveFootprint(fixture.roleId);
  expect(after.roleStatus).toBe("archived");
  expect(after.roleArchived).toBe(true);
  expect(
    after.campaignStatus === null || after.campaignStatus === "archived",
  ).toBe(true);
  expect(after.mailboxes).toHaveLength(before.mailboxes.length);
  expect(
    after.mailboxes.every((mailbox) => mailbox.retired || mailbox.released),
  ).toBe(true);
  expect(after.archivedAuditRows).toBe(1);

  await page.reload();
  await waitForLandmark(roleOverview(page));
  await expect(archivedBadge).toBeVisible();
  await expect(archiveButton).toHaveCount(0);
  await expectNoAccessibilityViolations({
    attachmentName: "archived-role-overview-axe",
    page,
    testInfo,
  });
  await testInfo.attach("archived-role-overview", {
    body: await page.screenshot({ animations: "disabled" }),
    contentType: "image/png",
  });

  // A released mailbox's row survives the archive, so the Company register
  // keeps listing it and says it is released rather than ready.
  const infrastructure = englishMessages.Product.Company.infrastructure;
  const releasedCount = after.mailboxes.filter(
    (mailbox) => mailbox.released,
  ).length;
  expect(releasedCount).toBeGreaterThan(0);
  await page.goto(`/companies/${fixture.companySlug}`);
  const register = workspaceMain(page)
    .locator('[data-slot="card"]')
    .filter({
      has: page.getByText(infrastructure.title, { exact: true }),
    });
  await expect(
    register.getByText(
      infrastructure.releasedFrom.replace("{role}", "Senior SDR"),
      { exact: true },
    ),
  ).toHaveCount(releasedCount);
  await expect(
    register.getByText(infrastructure.heldBy.replace("{role}", "Senior SDR"), {
      exact: true,
    }),
  ).toHaveCount(0);
  await expect(
    register.getByText(infrastructure.mailboxStatuses.ready, { exact: true }),
  ).toHaveCount(0);
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    await register.scrollIntoViewIfNeeded();
    await expectNoAccessibilityViolations({
      attachmentName: `archived-role-company-register-${width}-axe`,
      page,
      testInfo,
    });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    // The card hides its overflow, so the page width cannot show an address
    // that runs past its own column or the card's edge.
    expect(
      await register.evaluate((card) => {
        const cardBox = card.getBoundingClientRect();
        return [...card.querySelectorAll("*")]
          .filter((element) => {
            const box = element.getBoundingClientRect();
            return (
              box.width > 0 &&
              (element.scrollWidth > element.clientWidth + 1 ||
                box.left < cardBox.left - 1 ||
                box.right > cardBox.right + 1)
            );
          })
          .map(
            (element) =>
              `${element.tagName.toLowerCase()}: ${element.textContent?.slice(0, 60) ?? ""}`,
          );
      }),
    ).toEqual([]);
    await testInfo.attach(`archived-role-company-register-${width}`, {
      body: await register.screenshot({ animations: "disabled" }),
      contentType: "image/png",
    });
  }
});

test("explains that outreach is still in flight and changes nothing", async ({
  page,
  syntheticSession,
}, testInfo) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const fixture = await createOutreachFixture(
    "live",
    syntheticSession.ids.memberId,
    { approveRoleBrain: true },
  );
  const before = await readRoleArchiveFootprint(fixture.roleId);
  expect(before.campaignStatus).toBe("launched");

  const overview = await openOverview(page, fixture.roleId);
  await overview.getByRole("button", { name: copy.action }).click();
  const dialog = page.getByRole("dialog", { name: copy.dialog.title });
  await dialog.getByRole("button", { name: copy.dialog.confirm }).click();

  await expect(dialog.getByRole("alert")).toHaveText(
    copy.errors.outreachInFlight,
  );
  await expect(dialog).toBeVisible();
  expect(await readRoleArchiveFootprint(fixture.roleId)).toEqual(before);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
  await expectNoAccessibilityViolations({
    attachmentName: "archive-role-in-flight-axe",
    page,
    testInfo,
  });
  await testInfo.attach("archive-role-in-flight", {
    body: await page.screenshot({ animations: "disabled" }),
    contentType: "image/png",
  });

  await dialog.getByRole("button", { name: copy.dialog.cancel }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    workspaceMain(page).getByText(role.header.status.active, { exact: true }),
  ).toBeVisible();
});
