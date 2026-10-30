import { randomUUID } from "node:crypto";

import {
  expect,
  type Locator,
  type Page,
  type TestInfo,
} from "@playwright/test";
import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import englishMessages from "../messages/en.json";
import { approveCandidate, rejectCandidate } from "./candidate-decision";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { insertCompanyBrainFixtureVersion } from "./company-brain-fixture";
import {
  approveAndNextButton,
  approvedStatus,
  candidateItem,
  expectReviewProgress,
  openCandidate,
  openReviewStep,
  rejectedStatus,
  sourcingWorkspace,
} from "./sourcing-review-locators";
import {
  readCandidateApprovalFootprint,
  readNewestSourcingRunIdentity,
  readReviewPublicationFootprint,
  readRoleActivationFootprint,
} from "./sourcing-fixture";
import { settleActivationJourneyJob } from "./sourcing-activation-worker-bridge";
import { runSourcingWorkerBridge } from "./sourcing-worker-bridge";

const roles = englishMessages.Product.Roles;
const role = englishMessages.Product.Role;
const sourcing = role.sourcing;
const rejection = englishMessages.Product.rejection;
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

async function createSyntheticCompany(memberId: string) {
  const id = randomUUID();
  const suffix = id.slice(0, 8);
  const company = {
    id,
    name: `Activation Journey ${suffix}`,
    slug: `activation-journey-${suffix}`,
  };
  const owner = new Client({
    application_name: "provena_e2e_activation_journey_prerequisite",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  try {
    await owner.connect();
    await owner.query("begin");
    await owner.query("set local role provena_migrator");
    await owner.query(
      `insert into app.companies (id, name, slug, status, time_zone, created_by_member_id)
       values ($1::uuid, $2::text, $3::text, 'active', 'America/Toronto', $4::uuid)`,
      [company.id, company.name, company.slug, memberId],
    );
    const brainId = randomUUID();
    await owner.query(
      `insert into app.company_brains (id, company_id) values ($1::uuid, $2::uuid)`,
      [brainId, company.id],
    );
    await insertCompanyBrainFixtureVersion(owner, {
      brainId,
      memberId,
      state: "nine",
    });
    await owner.query("commit");
    return company;
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    await owner.end().catch(() => undefined);
  }
}

async function submitAction(page: Page, button: Locator) {
  const response = page.waitForResponse(
    (candidate) =>
      candidate.request().method() === "POST" &&
      "next-action" in candidate.request().headers(),
  );
  await button.click();
  expect((await response).ok()).toBe(true);
}

async function attachScreenshot(page: Page, testInfo: TestInfo, name: string) {
  const path = testInfo.outputPath(`${name}.png`);
  await page.screenshot({ path, fullPage: true });
  await testInfo.attach(name, { path, contentType: "image/png" });
}

test("a created Draft crosses Brain, strategy, activation, search, and saved candidate review", async ({
  page,
  syntheticSession,
}, testInfo) => {
  test.setTimeout(240_000);
  const company = await createSyntheticCompany(syntheticSession.ids.memberId);
  const title = `Synthetic Engineer ${randomUUID().slice(0, 8)}`;

  await page.goto("/roles");
  await page.getByRole("button", { name: roles.create.trigger }).click();
  const create = page.getByRole("dialog", { name: roles.create.title });
  await create
    .getByRole("button", { name: roles.create.company.triggerLabel })
    .click();
  await create.getByLabel(roles.create.company.label).fill(company.name);
  const companyOption = page
    .getByRole("option")
    .filter({ hasText: company.name });
  await expect(companyOption).toHaveCount(1);
  await companyOption.click();
  await create.getByLabel(roles.create.roleTitle.label).fill(title);
  await Promise.all([
    page.waitForURL(/\/roles\/[0-9a-f-]+$/u),
    create.getByRole("button", { name: roles.create.submit }).click(),
  ]);
  const roleId = new URL(page.url()).pathname.split("/").at(-1);
  if (!roleId || !uuid.test(roleId))
    throw new Error("Create Role did not return a Role ID");
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await expect(
    page.getByText(role.header.status.draft, { exact: true }),
  ).toBeVisible();
  expect(await readRoleActivationFootprint(roleId)).toMatchObject({
    status: "draft",
    runCount: 0,
    searchJobs: 0,
    activationAudits: 0,
  });

  const transcript = page
    .locator('[data-slot="card"]')
    .filter({ hasText: role.overview.transcript.liveDescription });
  await transcript
    .getByLabel(role.overview.transcript.pasteLabel)
    .fill(
      "Manager: TypeScript is required for this synthetic engineering role.",
    );
  await submitAction(
    page,
    transcript.getByRole("button", {
      name: role.overview.transcript.savePaste,
    }),
  );
  const brain = page
    .locator('[data-slot="card"]')
    .filter({ hasText: role.overview.brain.title });
  await submitAction(
    page,
    brain.getByRole("button", { name: role.overview.brain.generation.extract }),
  );
  await expect(
    brain.getByText(role.overview.brain.generation.processingTitle),
  ).toBeVisible();
  expect((await settleActivationJourneyJob("brain", roleId)).portCalls).toBe(1);
  await page.reload();
  await expect(brain.getByText("Draft (v1)")).toBeVisible();
  await brain
    .getByRole("button", { name: role.overview.brain.approve })
    .click();
  const brainApproval = page.getByRole("dialog", {
    name: role.overview.brain.approvalDialog.title,
  });
  await submitAction(
    page,
    brainApproval.getByRole("button", {
      name: role.overview.brain.approvalDialog.confirm,
    }),
  );
  await expect(brain.getByText("Approved (v1)")).toBeVisible();
  await page.getByRole("link", { name: role.header.tabs.sourcing }).click();
  // A Role with nothing to review opens on Set up, and the URL names it.
  await expect(page).toHaveURL(`/roles/${roleId}/sourcing?step=setup`);
  await expect(
    page.getByText(role.header.status.draft, { exact: true }),
  ).toBeVisible();

  await page
    .getByLabel(sourcing.chat.inputLabel, { exact: true })
    .fill("Find synthetic engineers with TypeScript experience");
  await submitAction(
    page,
    page.getByRole("button", { name: sourcing.chat.send, exact: true }),
  );
  expect((await settleActivationJourneyJob("chat", roleId)).portCalls).toBe(1);
  await page.reload();
  await expect(
    (await sourcingWorkspace(page)).getByText("Engineer", { exact: true }),
  ).toBeVisible();
  await submitAction(
    page,
    page.getByRole("button", { name: sourcing.approval.approve }),
  );
  await expect(
    page.getByRole("button", { name: sourcing.approval.undo }),
  ).toBeVisible();
  await expect(
    page.getByText(role.header.status.draft, { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: sourcing.footer.runSearch }),
  ).toBeDisabled();
  await expect(
    page.getByText(sourcing.run.roleInactive, { exact: true }),
  ).toBeVisible();
  expect(await readRoleActivationFootprint(roleId)).toMatchObject({
    status: "draft",
    runCount: 0,
    searchJobs: 0,
    activationAudits: 0,
  });

  await submitAction(
    page,
    page.getByRole("button", { name: sourcing.activation.activate }),
  );
  await expect(
    page.getByText(role.header.status.active, { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: sourcing.footer.runSearch }),
  ).toBeEnabled();
  // The Role is Active, so the footer's activation row is gone and Run search
  // is the one filled action.
  await expect(
    page.getByRole("button", { name: sourcing.activation.activate }),
  ).toHaveCount(0);
  await expect(
    page.getByText(sourcing.activation.title, { exact: true }),
  ).toHaveCount(0);
  expect(await readRoleActivationFootprint(roleId)).toEqual({
    status: "active",
    runCount: 0,
    searchJobs: 0,
    activationAudits: 1,
  });
  await expectNoAccessibilityViolations({
    attachmentName: "created-role-activation-desktop-axe",
    page,
    testInfo,
  });
  await attachScreenshot(
    page,
    testInfo,
    "synthetic-sourcing-created-activation-desktop",
  );
  await page.setViewportSize({ width: 320, height: 800 });
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth,
    ),
  ).toBe(false);
  await expectNoAccessibilityViolations({
    attachmentName: "created-role-activation-narrow-axe",
    page,
    testInfo,
  });
  await attachScreenshot(
    page,
    testInfo,
    "synthetic-sourcing-created-activation-320",
  );

  await submitAction(
    page,
    page.getByRole("button", { name: sourcing.footer.runSearch }),
  );
  const queued = await readNewestSourcingRunIdentity(roleId);
  const settled = await runSourcingWorkerBridge(roleId, queued.runId, 3);
  expect(settled).toMatchObject({
    status: "completed",
    searchCalls: 1,
    forbiddenNetworkAttempts: 0,
  });
  await page.reload();
  await openReviewStep(page);
  await expectReviewProgress(page, { undecided: 3, ready: 0 });
  await expectNoAccessibilityViolations({
    attachmentName: "created-role-review-narrow-axe",
    page,
    testInfo,
  });
  await attachScreenshot(
    page,
    testInfo,
    "synthetic-sourcing-created-review-320",
  );
  // At phone width the list stands alone until a candidate is chosen.
  await openCandidate(page, "Worker Candidate 001");
  await expect(approveAndNextButton(page)).toBeEnabled();
  await expectNoAccessibilityViolations({
    attachmentName: "created-role-review-detail-narrow-axe",
    page,
    testInfo,
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await expectNoAccessibilityViolations({
    attachmentName: "created-role-review-desktop-axe",
    page,
    testInfo,
  });
  await attachScreenshot(
    page,
    testInfo,
    "synthetic-sourcing-created-review-desktop",
  );

  await approveCandidate(page, approveAndNextButton(page));
  await expect(candidateItem(page, "Worker Candidate 001")).toContainText(
    approvedStatus(),
  );
  // Approving moves on to the next candidate.
  const secondDetail = await openCandidate(page, "Worker Candidate 002");
  await rejectCandidate(
    page,
    secondDetail.getByRole("button", { name: rejection.trigger }),
    rejection.standards.too_senior,
  );
  await expect(candidateItem(page, "Worker Candidate 002")).toContainText(
    rejectedStatus(rejection.standards.too_senior),
  );
  // The third candidate stays undecided: there is no Skip to defer it with.
  expect(await readReviewPublicationFootprint(roleId)).toMatchObject({
    batches: 0,
    memberships: [],
    publicationOutbox: [],
    reviewResults: [
      { fullName: "Worker Candidate 001", disposition: "approved" },
      { fullName: "Worker Candidate 002", disposition: "rejected" },
      { fullName: "Worker Candidate 003", disposition: "pending" },
    ],
  });
  expect(await readCandidateApprovalFootprint(roleId)).toMatchObject({
    ready: 1,
    memberships: 0,
    enrichmentOutbox: 0,
  });
  await page.reload();
  await expectReviewProgress(page, { undecided: 1, ready: 1 });
  expect(await readRoleActivationFootprint(roleId)).toMatchObject({
    status: "active",
    runCount: 1,
    searchJobs: 1,
    activationAudits: 1,
  });
});
