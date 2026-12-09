import {
  expect,
  type Locator,
  type Page,
  type TestInfo,
} from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { outreachTab, waitForLandmark } from "./landmarks";
import {
  archiveSyntheticOutreachRole,
  createOutreachFixture,
  recordSyntheticInstantlyStatusRead,
} from "./outreach-fixture";

const sending = englishMessages.Product.Outreach.sending;
const stopped = sending.launch.stopped;
const progress = sending.progress;
const statusReadPrefix = progress.statusReadAt.slice(
  0,
  progress.statusReadAt.indexOf("{date}"),
);

async function openOutreach(page: Page, roleId: string): Promise<Locator> {
  await page.goto(`/roles/${roleId}/outreach`);
  return waitForLandmark(outreachTab(page));
}

async function inspectAtWidths(
  page: Page,
  testInfo: TestInfo,
  label: string,
): Promise<void> {
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await waitForLandmark(outreachTab(page));
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    await expectNoAccessibilityViolations({
      attachmentName: `${label}-${width}-axe`,
      page,
      testInfo,
    });
    await testInfo.attach(`${label}-${width}`, {
      body: await page.screenshot({ animations: "disabled", fullPage: true }),
      contentType: "image/png",
    });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}

/**
 * An archived Role's stop is confirmed only by Instantly readback recorded
 * through the worker's recovery function, never by Provena's own archive, and
 * only while the newest mapped read is at most an hour old.
 */
test("confirms an archived Role's provider stop only from a recent Instantly readback", async ({
  page,
  syntheticSession,
}, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const fixture = await createOutreachFixture(
    "live",
    syntheticSession.ids.memberId,
  );
  await archiveSyntheticOutreachRole(fixture.roleId, syntheticSession.ids);

  let tab = await openOutreach(page, fixture.roleId);
  let mailboxes = tab.getByRole("list", {
    exact: true,
    name: progress.mailboxesLabel,
  });
  await expect(
    tab.getByText(stopped.pendingTitle, { exact: true }),
  ).toBeVisible();
  await expect(
    tab.getByText(stopped.pendingDescription, { exact: true }),
  ).toBeVisible();
  await expect(
    mailboxes.getByText(progress.statusNotRead, { exact: true }),
  ).toBeVisible();
  await expect(
    mailboxes.getByText(progress.waitingForConfirmation, { exact: true }),
  ).toHaveCount(1);
  await inspectAtWidths(page, testInfo, "archived-stop-not-read");

  // Two Paused reads prove the stop at its generation, but both happened two
  // hours ago, so the stop is no longer current.
  const now = Date.now();
  await recordSyntheticInstantlyStatusRead(
    fixture.roleId,
    "paused",
    new Date(now - 120 * 60_000),
  );
  await recordSyntheticInstantlyStatusRead(
    fixture.roleId,
    "paused",
    new Date(now - 115 * 60_000),
  );
  await page.reload();
  tab = await waitForLandmark(outreachTab(page));
  mailboxes = tab.getByRole("list", {
    exact: true,
    name: progress.mailboxesLabel,
  });
  const lastRead = mailboxes.getByText(statusReadPrefix);
  await expect(lastRead).toHaveCount(1);
  const lastReadText = await lastRead.textContent();

  // A read that fails now moves recovery's attempt time, but neither the read
  // time shown nor the lapsed stop.
  await recordSyntheticInstantlyStatusRead(
    fixture.roleId,
    "unavailable",
    new Date(),
  );
  await page.reload();
  tab = await waitForLandmark(outreachTab(page));
  mailboxes = tab.getByRole("list", {
    exact: true,
    name: progress.mailboxesLabel,
  });
  await expect(
    tab.getByText(stopped.pendingTitle, { exact: true }),
  ).toBeVisible();
  await expect(
    tab.getByText(stopped.confirmedTitle, { exact: true }),
  ).toHaveCount(0);
  await expect(mailboxes.getByText(statusReadPrefix)).toHaveText(
    lastReadText ?? "",
  );
  await expect(
    mailboxes.getByText(progress.waitingForConfirmation, { exact: true }),
  ).toHaveCount(1);
  await expect(
    mailboxes.getByText(progress.launchStates.paused, { exact: true }),
  ).toHaveCount(0);
  await inspectAtWidths(page, testInfo, "archived-stop-lapsed");

  await recordSyntheticInstantlyStatusRead(
    fixture.roleId,
    "paused",
    new Date(),
  );
  await page.reload();
  tab = await waitForLandmark(outreachTab(page));
  mailboxes = tab.getByRole("list", {
    exact: true,
    name: progress.mailboxesLabel,
  });
  await expect(
    tab.getByText(stopped.confirmedTitle, { exact: true }),
  ).toBeVisible();
  await expect(
    tab.getByText(stopped.confirmedDescription, { exact: true }),
  ).toBeVisible();
  await expect(
    tab.getByText(stopped.pendingTitle, { exact: true }),
  ).toHaveCount(0);
  await expect(
    mailboxes.getByText(progress.launchStates.paused, { exact: true }),
  ).toBeVisible();
  await expect(
    mailboxes.getByText(progress.waitingForConfirmation, { exact: true }),
  ).toHaveCount(0);
  await expect(mailboxes.getByText(statusReadPrefix)).toHaveCount(1);
  await inspectAtWidths(page, testInfo, "archived-stop-confirmed");
});
