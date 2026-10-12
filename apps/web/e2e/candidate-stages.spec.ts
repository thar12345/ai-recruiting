import { expect, type Page, type TestInfo } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import {
  createCandidateStagesFixture,
  readCandidateStageFootprint,
} from "./candidate-stages-fixture";
import { waitForLandmark } from "./landmarks";

const progress = englishMessages.Product.Role.candidates.progress;
const states = englishMessages.Product.Role.candidates.states;

function recordButtonName(stage: string, name: string): string {
  return progress.recordFor.replace("{stage}", stage).replace("{name}", name);
}

function dialogTitle(stage: string, name: string): string {
  return progress.dialog.title
    .replace("{stage}", stage)
    .replace("{name}", name);
}

async function stagesRegion(page: Page) {
  return waitForLandmark(page.getByRole("region", { name: progress.title }));
}

async function attachScreenshot(
  page: Page,
  testInfo: TestInfo,
  name: string,
): Promise<void> {
  const path = testInfo.outputPath(`${name}.png`);
  await page.screenshot({ fullPage: true, path });
  await testInfo.attach(name, { contentType: "image/png", path });
}

test.describe("post-introduction progress on the Candidates tab", () => {
  test("records scheduled, interviewing and offer from the Candidates tab and survives a reload", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createCandidateStagesFixture(
      syntheticSession.ids.memberId,
    );
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/roles/${fixture.roleId}/candidates`);
    const region = await stagesRegion(page);
    const row = region.getByRole("row", {
      name: new RegExp(fixture.candidateName, "u"),
    });
    await expect(
      row.getByText(states.introduced, { exact: true }),
    ).toBeVisible();
    await attachScreenshot(page, testInfo, "progress-introduced-desktop");

    // Scheduled, with a note.
    await row
      .getByRole("button", {
        name: recordButtonName(states.scheduled, fixture.candidateName),
      })
      .click();
    const dialog = page.getByRole("dialog", {
      name: dialogTitle(states.scheduled, fixture.candidateName),
    });
    await expect(dialog).toBeVisible();
    await dialog
      .getByLabel(progress.dialog.reasonLabel)
      .fill("Phone screen booked for Thursday");
    await attachScreenshot(page, testInfo, "progress-dialog-desktop");
    await dialog.getByRole("button", { name: progress.dialog.save }).click();
    await expect(dialog).toBeHidden();
    await expect(
      row.getByText(states.scheduled, { exact: true }),
    ).toBeVisible();

    // Interviewing, then offer.
    for (const stage of [states.interviewing, states.offer]) {
      await row
        .getByRole("button", {
          name: recordButtonName(stage, fixture.candidateName),
        })
        .click();
      const next = page.getByRole("dialog", {
        name: dialogTitle(stage, fixture.candidateName),
      });
      await expect(next).toBeVisible();
      await next.getByRole("button", { name: progress.dialog.save }).click();
      await expect(next).toBeHidden();
      await expect(row.getByText(stage, { exact: true })).toBeVisible();
    }
    await expect(row.getByText(progress.terminal)).toBeVisible();
    await expect(row.getByRole("button")).toHaveCount(0);

    await page.reload();
    const reloaded = await stagesRegion(page);
    const reloadedRow = reloaded.getByRole("row", {
      name: new RegExp(fixture.candidateName, "u"),
    });
    await expect(
      reloadedRow.getByText(states.offer, { exact: true }),
    ).toBeVisible();
    await expect(reloadedRow.getByText(progress.terminal)).toBeVisible();
    await attachScreenshot(page, testInfo, "progress-offer-desktop");

    // Persistence is proved against the stored rows, not only the screen.
    const footprint = await readCandidateStageFootprint(fixture.candidacyId);
    expect(footprint.states.slice(-4)).toEqual([
      "introduced",
      "scheduled",
      "interviewing",
      "offer",
    ]);
    expect(footprint.stageEvents).toEqual([
      {
        actorKind: "member",
        reason: "Phone screen booked for Thursday",
        sourceType: "stage_update",
        toState: "scheduled",
      },
      {
        actorKind: "member",
        reason: null,
        sourceType: "stage_update",
        toState: "interviewing",
      },
      {
        actorKind: "member",
        reason: null,
        sourceType: "stage_update",
        toState: "offer",
      },
    ]);
    expect(footprint.currentState).toBe("offer");
    expect(footprint.lockVersion).toBe("3");
    expect(footprint.auditActions).toEqual([
      "candidate.stage_recorded",
      "candidate.stage_recorded",
      "candidate.stage_recorded",
    ]);
  });

  test("holds at phone width with an accessible dialog", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createCandidateStagesFixture(
      syntheticSession.ids.memberId,
    );
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto(`/roles/${fixture.roleId}/candidates`);
    const region = await stagesRegion(page);
    await expect(
      region.getByText(fixture.candidateName, { exact: true }),
    ).toBeVisible();
    const overflow = await page
      .locator('[data-slot="sidebar-inset"]')
      .evaluate((element) => element.scrollWidth - element.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await expectNoAccessibilityViolations({
      attachmentName: "progress-phone-axe-results",
      page,
      testInfo,
    });
    await attachScreenshot(page, testInfo, "progress-phone");

    await region
      .getByRole("button", {
        name: recordButtonName(states.scheduled, fixture.candidateName),
      })
      .click();
    const dialog = page.getByRole("dialog", {
      name: dialogTitle(states.scheduled, fixture.candidateName),
    });
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByLabel(progress.dialog.occurredAtLabel),
    ).toBeVisible();
    await expectNoAccessibilityViolations({
      attachmentName: "progress-phone-dialog-axe-results",
      page,
      testInfo,
    });
    await attachScreenshot(page, testInfo, "progress-dialog-phone");

    await dialog
      .getByRole("button", { name: englishMessages.Product.Common.cancel })
      .first()
      .click();
    await expect(dialog).toBeHidden();
    await expect(
      region.getByRole("button", {
        name: recordButtonName(states.scheduled, fixture.candidateName),
      }),
    ).toBeFocused();
    const footprint = await readCandidateStageFootprint(fixture.candidacyId);
    expect(footprint.stageEvents).toEqual([]);
  });
});
