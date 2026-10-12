import { expect } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { approveCandidate } from "./candidate-decision";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { workspaceMain } from "./landmarks";
import {
  candidateRow,
  expectReviewProgress,
  openReviewStep,
  openSetupStep,
  expectReviewProgress,
  reviewCandidatesLink,
  sourcingWorkspace,
} from "./sourcing-review-locators";
import {
  createSourcingFixture,
  makeZonelessDraftRole,
  markHistoricalCompletedRunDraft,
  readNewestSourcingRunIdentity,
  readReviewPublicationFootprint,
  readRoleActivationFootprint,
  readRoleTimeZone,
  seedSourcingStrategy,
} from "./sourcing-fixture";
import { runSourcingWorkerBridge } from "./sourcing-worker-bridge";

const sourcing = englishMessages.Product.Role.sourcing;
const decision = sourcing.results.decision;
const rejection = englishMessages.Product.rejection;
const role = englishMessages.Product.Role;

const spec = {
  filters: [
    {
      field: "current_title",
      mode: "include",
      values: ["Engineer"],
      companyIds: null,
      min: null,
      max: null,
      radiusKm: null,
    },
  ],
  ranking: [],
  sort: "stable",
};

test("a historical completed Draft run becomes reviewable through explicit activation without another search", async ({
  page,
  syntheticSession,
}, testInfo) => {
  test.setTimeout(180_000);
  const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
  await seedSourcingStrategy(
    fixture.roleId,
    fixture.memberId,
    spec,
    "Current title includes Engineer",
    "No ranking criteria yet.",
  );
  await page.goto(`/roles/${fixture.roleId}/sourcing`);
  await page.getByRole("button", { name: sourcing.approval.approve }).click();
  const runButton = page.getByRole("button", {
    name: sourcing.footer.runSearch,
  });
  await expect(runButton).toBeEnabled();
  const requestRun = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      "next-action" in response.request().headers(),
  );
  await runButton.click();
  expect((await requestRun).ok()).toBe(true);
  const queued = await readNewestSourcingRunIdentity(fixture.roleId);
  const settled = await runSourcingWorkerBridge(
    fixture.roleId,
    queued.runId,
    3,
  );
  expect(settled).toMatchObject({
    status: "completed",
    searchCalls: 1,
    forbiddenNetworkAttempts: 0,
  });
  await markHistoricalCompletedRunDraft(fixture.roleId, queued.runId);
  expect(await readRoleActivationFootprint(fixture.roleId)).toMatchObject({
    status: "draft",
    runCount: 1,
    searchJobs: 1,
    activationAudits: 0,
  });

  await page.goto(`/roles/${fixture.roleId}/sourcing`);
  await sourcingWorkspace(page);
  await expect(
    workspaceMain(page).getByText(role.header.status.draft, { exact: true }),
  ).toBeVisible();
  // One banner says why nothing can be decided yet; no row offers a control.
  await openReviewStep(page);
  await expect(
    (await sourcingWorkspace(page)).getByText(
      decision.banner.roleInactiveTitle,
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: decision.approve }),
  ).toHaveCount(0);
  await expectReviewProgress(page, { undecided: 3, ready: 0 });
  await openSetupStep(page);
  await expect(
    page.getByRole("button", { name: sourcing.run.runAgain }),
  ).toBeDisabled();
  const activate = page.getByRole("button", {
    name: sourcing.activation.activate,
  });
  await expect(activate).toBeEnabled();
  const draftDesktop = testInfo.outputPath(
    "synthetic-sourcing-draft-desktop.png",
  );
  await page.screenshot({ path: draftDesktop, fullPage: true });
  await testInfo.attach("synthetic-sourcing-draft-desktop", {
    path: draftDesktop,
    contentType: "image/png",
  });
  const before = await readRoleActivationFootprint(fixture.roleId);
  await activate.click();
  await expect(
    page.getByText(role.header.status.active, { exact: true }),
  ).toBeVisible();
  expect(await readRoleActivationFootprint(fixture.roleId)).toEqual({
    status: "active",
    runCount: before.runCount,
    searchJobs: before.searchJobs,
    activationAudits: 1,
  });
  await expect(
    page.getByRole("button", { name: sourcing.run.runAgain }),
  ).toBeEnabled();
  // The activated Role's next step is the review it could not start: the
  // footer offers it, and no activation row is left.
  await expect(reviewCandidatesLink(page, 3)).toBeVisible();
  await expect(
    page.getByRole("button", { name: sourcing.activation.activate }),
  ).toHaveCount(0);
  await openReviewStep(page);
  await expect(
    (await sourcingWorkspace(page)).getByText(
      decision.banner.roleInactiveTitle,
    ),
  ).toHaveCount(0);
  await expect(
    candidateRow(page, "Worker Candidate 001").getByRole("button", {
      name: decision.approve,
    }),
  ).toBeEnabled();
  await expectNoAccessibilityViolations({
    attachmentName: "historical-sourcing-activation-desktop-axe",
    page,
    testInfo,
  });
  const activationDesktop = testInfo.outputPath(
    "synthetic-sourcing-activation-desktop.png",
  );
  await page.screenshot({ path: activationDesktop, fullPage: true });
  await testInfo.attach("synthetic-sourcing-activation-desktop", {
    path: activationDesktop,
    contentType: "image/png",
  });
  await page.setViewportSize({ width: 320, height: 800 });
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth,
    ),
  ).toBe(false);
  const activationNarrow = testInfo.outputPath(
    "synthetic-sourcing-activation-320.png",
  );
  await page.screenshot({ path: activationNarrow, fullPage: true });
  await testInfo.attach("synthetic-sourcing-activation-320", {
    path: activationNarrow,
    contentType: "image/png",
  });

  await page.setViewportSize({ width: 1280, height: 900 });
  await approveCandidate(
    page,
    candidateRow(page, "Worker Candidate 001").getByRole("button", {
      name: decision.approve,
    }),
  );
  await expect(
    candidateRow(page, "Worker Candidate 001").getByText(decision.approved, {
      exact: true,
    }),
  ).toBeVisible();
  const secondRow = candidateRow(page, "Worker Candidate 002");
  await secondRow.getByRole("button", { name: rejection.trigger }).click();
  const dialog = page.getByRole("dialog", { name: rejection.title });
  await dialog
    .getByRole("button", { name: rejection.standards.too_senior })
    .click();
  await expect(
    secondRow.getByText(decision.rejected, { exact: true }),
  ).toBeVisible();
  // The third candidate is left undecided: there is no Skip to defer it with.
  const footprint = await readReviewPublicationFootprint(fixture.roleId);
  expect(footprint.reviewResults).toEqual([
    { fullName: "Worker Candidate 001", disposition: "approved" },
    { fullName: "Worker Candidate 002", disposition: "rejected" },
    { fullName: "Worker Candidate 003", disposition: "pending" },
  ]);
  expect(footprint).toMatchObject({
    batches: 0,
    memberships: [],
    publicationOutbox: [],
  });
  await page.reload();
  await expectReviewProgress(page, { undecided: 1 });
  expect(await readRoleActivationFootprint(fixture.roleId)).toEqual({
    status: "active",
    runCount: before.runCount,
    searchJobs: before.searchJobs,
    activationAudits: 1,
  });
  await page.setViewportSize({ width: 320, height: 800 });
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth,
    ),
  ).toBe(false);
  await expectNoAccessibilityViolations({
    attachmentName: "historical-sourcing-review-320-axe",
    page,
    testInfo,
  });
  const reviewNarrow = testInfo.outputPath("synthetic-sourcing-review-320.png");
  await page.screenshot({ path: reviewNarrow, fullPage: true });
  await testInfo.attach("synthetic-sourcing-review-320", {
    path: reviewNarrow,
    contentType: "image/png",
  });
});

test.describe("a Role that never recorded a time zone", () => {
  test.use({ timezoneId: "America/Chicago" });

  test("is activated with the time zone its Member reviews on the Sourcing tab", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await makeZonelessDraftRole(fixture.roleId);
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      spec,
      "Current title includes Engineer",
      "No ranking criteria yet.",
    );
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await page.getByRole("button", { name: sourcing.approval.approve }).click();

    const field = page.getByRole("combobox", {
      name: sourcing.activation.timeZoneField.label,
    });
    await expect(field).toHaveValue("America/Chicago");
    const activate = page.getByRole("button", {
      name: sourcing.activation.activate,
    });
    await expect(activate).toBeEnabled();

    await page
      .getByRole("button", { name: sourcing.activation.timeZoneField.trigger })
      .click();
    await field.fill("Tokyo");
    await page.getByRole("option", { name: "Asia/Tokyo" }).click();
    await expect(field).toHaveValue("Asia/Tokyo");
    await expectNoAccessibilityViolations({
      attachmentName: "zoneless-role-activation-axe",
      page,
      testInfo,
    });

    await activate.click();
    await expect(
      page.getByText(role.header.status.active, { exact: true }),
    ).toBeVisible();
    // Active, the Role has nothing left to activate: the row is gone, and the
    // zone it saved is read from the database, not from the page.
    await expect(
      page.getByRole("button", { name: sourcing.activation.activate }),
    ).toHaveCount(0);
    await expect(
      page.getByText(sourcing.activation.title, { exact: true }),
    ).toHaveCount(0);
    expect(await readRoleTimeZone(fixture.roleId)).toBe("Asia/Tokyo");
    expect(await readRoleActivationFootprint(fixture.roleId)).toMatchObject({
      status: "active",
      runCount: 0,
      activationAudits: 1,
    });
    await expect(
      page.getByRole("button", { name: sourcing.footer.runSearch }),
    ).toBeEnabled();

    await page.setViewportSize({ width: 320, height: 800 });
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth >
          document.documentElement.clientWidth,
      ),
    ).toBe(false);
  });
});
