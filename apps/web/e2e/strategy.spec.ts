import { randomUUID } from "node:crypto";

import type { Locator, Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { expect, test } from "./authenticated-test";
import { waitForLandmark, workspaceMain } from "./landmarks";
import {
  activateNewerStrategyFixturePrompt,
  advanceStrategyFixtureRoleBrain,
  createStrategyFixture,
  readStrategyFixtureEvidence,
  readStrategyFixtureReadiness,
  retireStrategyFixturePrompt,
} from "./strategy-fixture";
import {
  settleLatestStrategyAgentTurn,
  settleLatestStrategyJob,
} from "./strategy-harness-client";

const strategy = englishMessages.Product.Role.sourcing.strategy;
const agent = strategy.agent;

/**
 * The Strategy panel's own heading, which is what says the route has streamed
 * into the page rather than sitting in React's hidden streaming container --
 * see `landmarks.ts`. A Role with no Strategy version titles the panel plainly;
 * one with a version numbers it, so cases that have generated say which.
 */
function strategyHeading(page: Page, version?: number): Locator {
  return page.getByRole("heading", {
    exact: true,
    level: 2,
    name:
      version === undefined
        ? strategy.title
        : strategy.versionTitle.replace("{version, number}", String(version)),
  });
}

async function expectNoHorizontalOverflow(
  page: Page,
  viewportWidth: number,
): Promise<void> {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(viewportWidth);
}

async function expectBlocksBesideEachOther(
  filters: Locator,
  criteria: Locator,
): Promise<void> {
  const [filtersBox, criteriaBox] = await Promise.all([
    filters.boundingBox(),
    criteria.boundingBox(),
  ]);
  expect(filtersBox).not.toBeNull();
  expect(criteriaBox).not.toBeNull();
  expect(Math.abs((filtersBox?.y ?? 0) - (criteriaBox?.y ?? 0))).toBeLessThan(
    2,
  );
  expect(criteriaBox?.x ?? 0).toBeGreaterThan(filtersBox?.x ?? 0);
}

async function expectBlocksStacked(
  filters: Locator,
  criteria: Locator,
): Promise<void> {
  const [filtersBox, criteriaBox] = await Promise.all([
    filters.boundingBox(),
    criteria.boundingBox(),
  ]);
  expect(filtersBox).not.toBeNull();
  expect(criteriaBox).not.toBeNull();
  expect(criteriaBox?.y ?? 0).toBeGreaterThan(filtersBox?.y ?? 0);
}

async function tabTo(page: Page, target: Locator): Promise<void> {
  for (let index = 0; index < 40; index += 1) {
    await page.keyboard.press("Tab");
    if (
      await target.evaluate(
        (element) => element.ownerDocument.activeElement === element,
      )
    ) {
      return;
    }
  }
  throw new Error("Keyboard focus did not reach the expected control.");
}

test.describe("persisted Strategy workspace", () => {
  test.afterAll(async () => retireStrategyFixturePrompt());

  test("queues and renders exact fake-generated Strategy truth beside the live A5 surface", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    test.slow();
    const fixture = await createStrategyFixture(syntheticSession.ids, {
      prerequisite: "approved",
    });
    await page.setViewportSize({ height: 900, width: 1_280 });
    await page.goto(`/roles/${fixture.roleId}/sourcing`);

    await expect(
      page.getByRole("heading", {
        level: 2,
        name: strategy.title,
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByText(strategy.states.notStarted.label),
    ).toBeVisible();
    await expect(page.getByText(fixture.roleBrainVersionId)).toHaveCount(0);
    await expect(page.getByText(fixture.companyBrainVersionId)).toHaveCount(0);
    await expect(page.locator('[data-slot="sourcing-preview"]')).toHaveCount(0);
    await expect(page.getByLabel(/prompt/iu)).toHaveCount(0);

    const generate = page.getByRole("button", {
      name: strategy.actions.generate,
      exact: true,
    });
    await generate.focus();
    await expect(generate).toBeFocused();
    await generate.press("Enter");
    await expect(
      page.getByRole("button", {
        name: strategy.actions.queued,
        exact: true,
      }),
    ).toBeDisabled();
    await page.reload();
    await expect(
      page.getByRole("button", {
        name: strategy.actions.queued,
        exact: true,
      }),
    ).toBeDisabled();
    await expect(readStrategyFixtureEvidence(fixture)).resolves.toMatchObject({
      approvalCount: 0,
      bucketSubmissionCount: 1,
      feedbackCount: 0,
      jobCount: 1,
      outboxCount: 1,
      versionCount: 0,
    });

    const settled = await settleLatestStrategyJob(fixture.roleId, "success");
    expect(settled).toMatchObject({
      criterionCount: 3,
      filterCount: 4,
      outcome: "completed",
      providerRequestCount: 1,
      sourceCount: 7,
      versionNumber: 1,
    });
    const versionHeading = page.getByRole("heading", {
      level: 2,
      name: strategy.versionTitle.replace("{version, number}", "1"),
      exact: true,
    });
    await expect(versionHeading).toBeVisible({ timeout: 30_000 });
    await expect(versionHeading).toBeFocused();

    const filters = page.getByRole("region", {
      name: strategy.blocks.filters.title,
    });
    const criteria = page.getByRole("region", {
      name: strategy.blocks.criteria.title,
    });
    await expect(filters).toContainText("Targeting:");
    await expect(filters).toContainText("Hard constraint:");
    await expect(criteria).toContainText("Outbound builder");
    await expect(filters).toContainText("less than 500");
    await expect(criteria).toContainText("High priority");
    for (const reference of [
      "exclude_current_ae",
      "target_headcount",
      "target_titles",
    ]) {
      await expect(filters).not.toContainText(reference);
      await expect(criteria).not.toContainText(reference);
    }
    await expectBlocksBesideEachOther(filters, criteria);
    await expect(page.getByText(fixture.strategyId)).toHaveCount(0);
    await expect(page.getByText(fixture.promptVersionId)).toHaveCount(0);
    await expect(
      page.getByText(fixture.promptProvider, { exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByText(fixture.promptModel, { exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByText("7 evidence references", { exact: true }),
    ).toHaveCount(1);
    await expect(
      page.getByText(strategy.states.generatedUnreviewed.label, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByText(strategy.states.generatedUnreviewed.description, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.locator('[data-slot="sourcing-preview"]')).toHaveCount(0);
    await expect(readStrategyFixtureEvidence(fixture)).resolves.toEqual({
      agentAssistantMessageCount: 0,
      agentJobCount: 0,
      agentJobSucceededCount: 0,
      agentMemberMessageCount: 0,
      agentOutboxCount: 0,
      agentOutboxSucceededCount: 0,
      agentProposalConfirmedCount: 0,
      agentProposalCount: 0,
      agentProposalNoChangeCount: 0,
      agentProposalPendingCount: 0,
      agentProposalRejectedCount: 0,
      agentProposalStaleCount: 0,
      aiRunCount: 1,
      aiRunSourceCount: 2,
      approvalCount: 0,
      bucketSubmissionCount: 1,
      criterionCount: 3,
      currentStrategyVersionId: settled.versionId,
      feedbackCount: 0,
      jobCount: 1,
      latestApprovedStrategyVersionId: null,
      outboxCount: 1,
      sourceCount: 7,
      versionCount: 1,
    });

    await expectNoAccessibilityViolations({
      attachmentName: "strategy-workspace-1280-axe-results",
      page,
      testInfo,
    });
    await testInfo.attach("strategy-workspace-1280", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });

    for (const viewport of [
      { height: 900, label: "768", width: 768 },
      { height: 800, label: "320", width: 320 },
    ] as const) {
      await page.setViewportSize(viewport);
      await expectBlocksStacked(filters, criteria);
      await expectNoHorizontalOverflow(page, viewport.width);
      await expectNoAccessibilityViolations({
        attachmentName: `strategy-workspace-${viewport.label}-axe-results`,
        page,
        testInfo,
      });
      await testInfo.attach(`strategy-workspace-${viewport.label}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
    }
  });

  test("survives terminal refusal, exact manual retry, and reload", async ({
    page,
    syntheticSession,
  }) => {
    test.slow();
    const fixture = await createStrategyFixture(syntheticSession.ids, {
      prerequisite: "approved",
    });
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await page
      .getByRole("button", { name: strategy.actions.generate, exact: true })
      .click();
    await expect(
      page.getByRole("button", {
        name: strategy.actions.queued,
        exact: true,
      }),
    ).toBeDisabled();
    const failed = await settleLatestStrategyJob(fixture.roleId, {
      errorCode: "provider_refused",
      kind: "failure",
    });
    expect(failed).toMatchObject({
      outcome: "failed",
      providerRequestCount: 1,
      versionId: null,
    });
    await page.reload();
    // `page.reload` resolves on `load` exactly as `page.goto` does, so the
    // panel is waited for again here. See `landmarks.ts`.
    await waitForLandmark(strategyHeading(page));
    const workspace = workspaceMain(page);
    await expect(
      workspace.getByText(strategy.states.failed.title),
    ).toBeVisible();
    await expect(workspace.getByText("provider_refused")).toHaveCount(0);

    const retry = page.getByRole("button", {
      name: strategy.actions.retry,
      exact: true,
    });
    await retry.focus();
    await retry.press("Enter");
    await expect(
      workspace.getByText(strategy.states.retrying.title),
    ).toBeVisible();
    await page.reload();
    await waitForLandmark(strategyHeading(page));
    await expect(
      workspace.getByText(strategy.states.retrying.title),
    ).toBeVisible();

    const completed = await settleLatestStrategyJob(fixture.roleId, "success");
    expect(completed).toMatchObject({
      outcome: "completed",
      providerRequestCount: 1,
      versionNumber: 1,
    });
    await page.reload();
    await expect(
      page.getByRole("heading", {
        level: 2,
        name: strategy.versionTitle.replace("{version, number}", "1"),
      }),
    ).toBeVisible({ timeout: 10_000 });
    await expect(
      workspace.getByText(strategy.states.generatedUnreviewed.label, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      workspace.getByText(strategy.states.generatedUnreviewed.description, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(readStrategyFixtureEvidence(fixture)).resolves.toMatchObject({
      aiRunCount: 2,
      approvalCount: 0,
      bucketSubmissionCount: 2,
      feedbackCount: 0,
      jobCount: 2,
      outboxCount: 2,
      versionCount: 1,
    });
  });

  test("reviews and appends an identifier-only Filters V1 compatibility repair", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    test.slow();
    const fixture = await createStrategyFixture(syntheticSession.ids, {
      prerequisite: "approved",
      roleStatus: "active",
    });
    await page.setViewportSize({ height: 900, width: 1_280 });
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await page
      .getByRole("button", { name: strategy.actions.generate, exact: true })
      .click();
    await settleLatestStrategyJob(fixture.roleId, "success");
    await page.reload();
    await waitForLandmark(strategyHeading(page, 1));

    const execution = page.getByRole("region", {
      name: strategy.execution.title,
    });
    const repair = execution.getByRole("button", {
      name: strategy.execution.repair.open,
    });
    await expect(repair).toBeVisible();
    await repair.click();
    const dialog = page.getByRole("dialog", {
      name: strategy.execution.repair.title,
    });
    await expect(dialog).toContainText(
      strategy.execution.repair.beforeFiltersV1,
    );
    await expect(dialog).toContainText(
      strategy.execution.repair.afterFiltersV3,
    );
    const postedNames = await dialog
      .locator("form input[name]")
      .evaluateAll((inputs) =>
        inputs.map((input) => input.getAttribute("name")).sort(),
      );
    expect(postedNames).toEqual([
      "expectedContentChecksum",
      "expectedCurrentVersionId",
      "expectedFiltersSchemaVersion",
      "expectedMappingContractId",
      "expectedRootLockVersion",
      "idempotencyKey",
      "proposalChecksum",
      "reason",
      "roleId",
      "warningAcknowledged",
    ]);
    expect(postedNames).not.toContain("afterState");
    expect(postedNames).not.toContain("content");

    await dialog
      .getByLabel(strategy.execution.repair.reasonLabel)
      .fill("Adopt the reviewed executable Filters contract");
    await dialog
      .getByRole("button", { name: strategy.execution.repair.confirm })
      .click();
    await expect(strategyHeading(page, 2)).toBeVisible();
    await expect(
      page.getByText(strategy.states.changedUnreviewed.label, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(strategy.execution.states.unapproved.label, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(readStrategyFixtureEvidence(fixture)).resolves.toMatchObject({
      approvalCount: 0,
      feedbackCount: 1,
      versionCount: 2,
    });

    await page.reload();
    await waitForLandmark(strategyHeading(page, 2));
    await expect(
      page.getByRole("button", { name: strategy.execution.repair.open }),
    ).toHaveCount(0);
    await expectNoAccessibilityViolations({
      attachmentName: "strategy-compatibility-1280-axe-results",
      page,
      testInfo,
    });
    await testInfo.attach("strategy-compatibility-1280", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });

    await page.setViewportSize({ height: 800, width: 320 });
    await expectNoHorizontalOverflow(page, 320);
    await testInfo.attach("strategy-compatibility-320", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
  });

  test("edits, approves, and relocks the exact current Strategy", async ({
    page,
    syntheticSession,
  }) => {
    test.slow();
    const fixture = await createStrategyFixture(syntheticSession.ids, {
      prerequisite: "approved",
      roleStatus: "active",
    });
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await page
      .getByRole("button", { name: strategy.actions.generate, exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: strategy.actions.queued, exact: true }),
    ).toBeDisabled();
    await settleLatestStrategyJob(fixture.roleId, "success");
    await page.reload();
    await expect(
      page.getByRole("heading", { level: 2, name: "Strategy v1" }),
    ).toBeVisible();

    await page
      .getByRole("button", {
        name: strategy.review.edit.buttonFor.replace(
          "{block}",
          strategy.blocks.criteria.title,
        ),
      })
      .click();
    const criteriaDialog = page.getByRole("dialog", {
      name: strategy.review.edit.criteriaTitle,
    });
    await criteriaDialog
      .getByLabel(strategy.review.editor.criterionLabel)
      .first()
      .fill("Pipeline systems builder");
    await criteriaDialog
      .getByLabel(strategy.review.edit.reasonLabel)
      .fill("Clarifies the highest-priority signal");
    await criteriaDialog
      .getByRole("button", { name: strategy.review.edit.save })
      .click();

    const versionTwo = page.getByRole("heading", {
      level: 2,
      name: "Strategy v2",
    });
    await expect(versionTwo).toBeVisible();
    await expect(versionTwo).toBeFocused();
    await expect(
      page.getByText(strategy.states.changedUnreviewed.label, { exact: true }),
    ).toBeVisible();
    await expect(readStrategyFixtureEvidence(fixture)).resolves.toMatchObject({
      approvalCount: 0,
      feedbackCount: 1,
      versionCount: 2,
    });

    const approvalLauncher = page.getByRole("button", {
      name: "Approve Strategy v2",
      exact: true,
    });
    await tabTo(page, approvalLauncher);
    await page.keyboard.press("Enter");
    const approvalDialog = page.getByRole("dialog", {
      name: "Approve Strategy v2",
    });
    await expect(approvalDialog).toBeVisible();
    await expect
      .poll(() =>
        approvalDialog.evaluate((dialog) =>
          dialog.contains(dialog.ownerDocument.activeElement),
        ),
      )
      .toBe(true);
    await page.keyboard.press("Tab");
    await expect
      .poll(() =>
        approvalDialog.evaluate((dialog) =>
          dialog.contains(dialog.ownerDocument.activeElement),
        ),
      )
      .toBe(true);
    await page.keyboard.press("Escape");
    await expect(approvalDialog).toHaveCount(0);
    await expect(approvalLauncher).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(approvalDialog).toBeVisible();
    await approvalDialog
      .getByLabel(
        "I reviewed Filters and Criteria and approve exact Strategy v2.",
      )
      .check();
    await approvalDialog
      .getByRole("button", { name: strategy.review.approval.approve })
      .click();
    await expect(
      page.getByText(strategy.execution.states.repairRequired.label, {
        exact: true,
      }),
    ).toBeVisible();
    await page.reload();
    await waitForLandmark(strategyHeading(page, 2));
    await expect(
      workspaceMain(page).getByText(
        strategy.execution.states.repairRequired.label,
        {
          exact: true,
        },
      ),
    ).toBeVisible();
    const approvedEvidence = await readStrategyFixtureEvidence(fixture);
    expect(approvedEvidence).toMatchObject({
      approvalCount: 1,
      feedbackCount: 1,
      versionCount: 2,
    });
    expect(approvedEvidence.latestApprovedStrategyVersionId).toBe(
      approvedEvidence.currentStrategyVersionId,
    );
    await expect(readStrategyFixtureReadiness(fixture)).resolves.toMatchObject({
      companyBrainVersionId: fixture.companyBrainVersionId,
      outcome: "ready",
      payloadNonNullFieldCount: 17,
      roleBrainVersionId: fixture.roleBrainVersionId,
      roleId: fixture.roleId,
      strategyId: fixture.strategyId,
      strategyVersionId: approvedEvidence.currentStrategyVersionId,
    });

    await page
      .getByRole("button", {
        name: strategy.review.edit.hardButton,
        exact: true,
      })
      .click();
    const hardDialog = page.getByRole("dialog", {
      name: strategy.review.edit.hardTitle,
    });
    const targetHeadcount = hardDialog.getByRole("checkbox", {
      name: /Make Current company headcount a mechanical exclusion/iu,
    });
    const targetTitles = hardDialog.getByRole("checkbox", {
      name: /Make Current title a mechanical exclusion/iu,
    });
    await expect(
      hardDialog
        .getByRole("region", {
          name: strategy.review.editor.beforeStructure,
        })
        .getByText("Current employment conditions", { exact: true }),
    ).toBeVisible();
    await expect(hardDialog.getByRole("checkbox")).toHaveCount(2);
    for (const structuralId of ["current_target", "current_target_predicate"]) {
      await expect(
        hardDialog.getByRole("checkbox", {
          name: new RegExp(`\\b${structuralId}\\b`, "u"),
        }),
      ).toHaveCount(0);
    }
    await expect(targetHeadcount).toBeVisible();
    await expect(targetHeadcount).not.toBeChecked();
    await expect(targetTitles).toBeVisible();
    await expect(targetTitles).not.toBeChecked();
    await targetHeadcount.check();
    await hardDialog
      .getByRole("button", {
        name: strategy.review.editor.makeHard,
        exact: true,
      })
      .click();
    await hardDialog
      .getByLabel(strategy.review.editor.criterionLabel)
      .last()
      .fill("Reviewed early-stage company size");
    await hardDialog
      .getByLabel(strategy.review.editor.criterionDescription)
      .last()
      .fill("Require experience at a company below the reviewed size.");
    await hardDialog
      .getByLabel(strategy.review.edit.reasonLabel)
      .fill("Make the correlated company-size rule mechanically excluding");
    await hardDialog
      .getByRole("button", { name: strategy.review.edit.save })
      .click();

    const versionThree = page.getByRole("heading", {
      level: 2,
      name: "Strategy v3",
    });
    await expect(versionThree).toBeVisible();
    await expect(versionThree).toBeFocused();
    await expect(
      page.getByText(strategy.execution.states.unapproved.label, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Approve Strategy v3", exact: true }),
    ).toBeEnabled();
    await expect(
      page.getByRole("region", { name: strategy.blocks.filters.title }),
    ).toContainText("same current employment");
    await expect(
      page.getByRole("region", { name: strategy.blocks.filters.title }),
    ).not.toContainText("target_headcount");
    await expect(
      page.getByRole("region", { name: strategy.blocks.criteria.title }),
    ).toContainText("Hard exclude");
    await expect(
      page.getByRole("region", { name: strategy.blocks.criteria.title }),
    ).not.toContainText("target_headcount");
    await page.reload();
    await expect(
      page.getByRole("heading", { level: 2, name: "Strategy v3" }),
    ).toBeVisible();
    await page
      .getByRole("button", {
        name: strategy.review.edit.hardButton,
        exact: true,
      })
      .click();
    const savedHardDialog = page.getByRole("dialog", {
      name: strategy.review.edit.hardTitle,
    });
    const savedHeadcount = savedHardDialog.getByRole("checkbox", {
      name: /Make Current company headcount a mechanical exclusion/iu,
    });
    const savedTitles = savedHardDialog.getByRole("checkbox", {
      name: /Make Current title a mechanical exclusion/iu,
    });
    await expect(savedHeadcount).toBeVisible();
    await expect(savedHeadcount).toBeChecked();
    await expect(savedTitles).toBeVisible();
    await expect(savedTitles).not.toBeChecked();
    await page.keyboard.press("Escape");
    await expect(savedHardDialog).toHaveCount(0);

    const relockedEvidence = await readStrategyFixtureEvidence(fixture);
    expect(relockedEvidence).toMatchObject({
      approvalCount: 1,
      feedbackCount: 2,
      versionCount: 3,
    });
    expect(relockedEvidence.currentStrategyVersionId).not.toBe(
      approvedEvidence.currentStrategyVersionId,
    );
    expect(relockedEvidence.latestApprovedStrategyVersionId).toBe(
      approvedEvidence.currentStrategyVersionId,
    );
    await expect(readStrategyFixtureReadiness(fixture)).resolves.toEqual({
      approvalId: null,
      companyBrainVersionId: null,
      contentChecksum: null,
      outcome: "strategy_unapproved",
      payloadNonNullFieldCount: 0,
      roleBrainVersionId: null,
      roleId: null,
      strategyId: null,
      strategyVersionId: null,
    });
  });

  test("confirms regeneration of a current Strategy after a newer prompt is activated", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    test.slow();
    const fixture = await createStrategyFixture(syntheticSession.ids, {
      prerequisite: "approved",
    });
    await page.setViewportSize({ height: 900, width: 1_280 });
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await page
      .getByRole("button", { name: strategy.actions.generate, exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: strategy.actions.queued, exact: true }),
    ).toBeDisabled();
    await settleLatestStrategyJob(fixture.roleId, "success");
    await page.reload();
    await waitForLandmark(strategyHeading(page, 1));
    const workspace = workspaceMain(page);
    const latestPromptAction = workspace.getByRole("button", {
      name: strategy.latestPrompt.action,
      exact: true,
    });
    await expect(
      workspace.getByText(strategy.states.generatedUnreviewed.label, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(latestPromptAction).toHaveCount(0);

    await activateNewerStrategyFixturePrompt();
    await page.reload();
    await waitForLandmark(strategyHeading(page, 1));
    await expect(
      workspace.getByText(strategy.latestPrompt.promptSupersededTitle, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      workspace.getByText(strategy.states.generatedUnreviewed.label, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.getByLabel(/prompt/iu)).toHaveCount(0);

    await tabTo(page, latestPromptAction);
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", {
      name: strategy.latestPrompt.dialog.title,
    });
    await expect(dialog).toBeVisible();
    for (const consequence of [
      strategy.latestPrompt.dialog.newVersion,
      strategy.latestPrompt.dialog.relock,
      strategy.latestPrompt.dialog.history,
    ]) {
      await expect(
        dialog.getByText(consequence, { exact: true }),
      ).toBeVisible();
    }
    await expectNoAccessibilityViolations({
      attachmentName: "strategy-latest-prompt-dialog-axe-results",
      page,
      testInfo,
    });
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(latestPromptAction).toBeFocused();
    await expect(readStrategyFixtureEvidence(fixture)).resolves.toMatchObject({
      bucketSubmissionCount: 1,
      jobCount: 1,
      versionCount: 1,
    });

    await page.setViewportSize({ height: 800, width: 390 });
    await latestPromptAction.click();
    await expect(dialog).toBeVisible();
    await expectNoHorizontalOverflow(page, 390);
    await dialog
      .getByRole("button", {
        name: strategy.latestPrompt.dialog.confirm,
        exact: true,
      })
      .click();
    await expect(
      workspace.getByRole("button", {
        name: strategy.actions.queued,
        exact: true,
      }),
    ).toBeDisabled();
    await expect(readStrategyFixtureEvidence(fixture)).resolves.toMatchObject({
      bucketSubmissionCount: 2,
      jobCount: 2,
      outboxCount: 2,
      versionCount: 1,
    });

    const regenerated = await settleLatestStrategyJob(
      fixture.roleId,
      "success",
    );
    expect(regenerated).toMatchObject({
      outcome: "completed",
      versionNumber: 2,
    });
    await page.reload();
    await waitForLandmark(strategyHeading(page, 2));
    await expect(
      workspace.getByText(strategy.states.generatedUnreviewed.label, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(latestPromptAction).toHaveCount(0);
    await expect(
      workspace.getByText(strategy.latestPrompt.promptSupersededTitle, {
        exact: true,
      }),
    ).toHaveCount(0);
  });

  test("keeps locked, inactive, and unknown Role routes distinct", async ({
    page,
    syntheticSession,
  }) => {
    const locked = await createStrategyFixture(syntheticSession.ids, {
      prerequisite: "unapproved",
    });
    await page.goto(`/roles/${locked.roleId}/sourcing`);
    // The Strategy panel is a `Card`, which carries no landmark role, so the
    // page's `main` is the closest scope and the panel's own heading is what
    // proves the route is live. See `landmarks.ts`.
    await waitForLandmark(strategyHeading(page));
    const lockedWorkspace = workspaceMain(page);
    await expect(
      lockedWorkspace.getByText(strategy.unavailable.roleBrainTitle, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      lockedWorkspace.getByRole("button", { name: strategy.actions.generate }),
    ).toHaveCount(0);

    const inactive = await createStrategyFixture(syntheticSession.ids, {
      prerequisite: "approved",
      roleStatus: "archived",
    });
    await page.goto(`/roles/${inactive.roleId}/sourcing`);
    await waitForLandmark(strategyHeading(page));
    const inactiveWorkspace = workspaceMain(page);
    await expect(
      inactiveWorkspace.getByText(strategy.unavailable.inactiveTitle, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      inactiveWorkspace.getByRole("button", {
        name: strategy.actions.generate,
      }),
    ).toHaveCount(0);

    await page.goto(`/roles/${randomUUID()}/sourcing`);
    await expect(page).toHaveTitle(
      englishMessages.AppState.notFound.documentTitle,
    );
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: englishMessages.AppState.notFound.title,
      }),
    ).toBeVisible();
    await expect(page.locator('head meta[name="robots"]')).toHaveAttribute(
      "content",
      "noindex",
    );
  });

  test("rechecks active membership before queuing generation", async ({
    page,
    revokeMember,
    syntheticSession,
  }) => {
    const fixture = await createStrategyFixture(syntheticSession.ids, {
      prerequisite: "approved",
    });
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await expect(
      page.getByRole("button", { name: strategy.actions.generate }),
    ).toBeVisible();
    await revokeMember();
    await page
      .getByRole("button", { name: strategy.actions.generate, exact: true })
      .click();

    await expect(page).toHaveURL("/not-authorized");
    await expect(readStrategyFixtureEvidence(fixture)).resolves.toMatchObject({
      bucketSubmissionCount: 0,
      jobCount: 0,
      outboxCount: 0,
      versionCount: 0,
    });
  });

  test("persists grounded chat, proposal decisions, warning acknowledgement, and refusal help", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    test.slow();
    const fixture = await createStrategyFixture(syntheticSession.ids, {
      prerequisite: "approved",
      roleStatus: "active",
    });
    await page.setViewportSize({ height: 900, width: 1_280 });
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await page
      .getByRole("button", { name: strategy.actions.generate, exact: true })
      .click();
    await settleLatestStrategyJob(fixture.roleId, "success");
    await page.reload();
    await expect(
      page.getByRole("heading", { level: 2, name: "Strategy v1" }),
    ).toBeVisible();

    const panel = page.locator('[data-slot="strategy-agent"]');
    const composer = panel.getByRole("textbox", { name: agent.composer.label });
    const log = panel.getByRole("log", { name: agent.log.label });
    await expect(
      panel.getByRole("heading", { name: agent.title }),
    ).toBeVisible();

    await composer.fill("Explain how the current Strategy reflects the Brain.");
    await composer.focus();
    await composer.press("Control+Enter");
    await expect(
      panel.getByText(agent.turn.status.pending.title, { exact: true }),
    ).toBeVisible();
    await expect(composer).toBeFocused();
    const explanation = await settleLatestStrategyAgentTurn(
      fixture.roleId,
      "grounded_explanation",
    );
    expect(explanation).toMatchObject({
      outcome: "completed",
      proposalId: null,
      providerRequestCount: 1,
      sourceCount: 1,
    });
    await expect(
      log.getByText("The current Strategy reflects the supplied Role context."),
    ).toBeVisible({ timeout: 10_000 });
    await expect(composer).toBeFocused();
    await expect(
      log.getByRole("button", { name: /Open source Role Brain/u }),
    ).toBeVisible();

    const rejectedReason = "Raise early-stage experience for this search.";
    await composer.fill(rejectedReason);
    await composer.press("Control+Enter");
    await settleLatestStrategyAgentTurn(fixture.roleId, "proposed_change");
    await expect(
      log.getByRole("button", { name: agent.proposal.confirm, exact: true }),
    ).toBeVisible({ timeout: 10_000 });
    await expect(
      log
        .getByRole("article", { name: agent.message.memberLabel })
        .filter({ hasText: rejectedReason })
        .getByText(rejectedReason, { exact: true }),
    ).toBeVisible();
    await log
      .getByRole("button", { name: agent.proposal.reject, exact: true })
      .press("Enter");
    await expect(
      log.getByText(agent.proposal.outcomes.rejected, { exact: true }),
    ).toBeVisible();
    await page.reload();
    await expect(
      log.getByText(agent.proposal.outcomes.rejected, { exact: true }),
    ).toBeVisible();

    const warningReason = "Increase the priority despite the Brain conflict.";
    await composer.fill(warningReason);
    await composer.press("Control+Enter");
    await settleLatestStrategyAgentTurn(fixture.roleId, "pushback_warning");
    const warningApply = log.getByRole("button", {
      name: agent.proposal.applyDespiteWarning,
      exact: true,
    });
    await expect(warningApply).toBeVisible({ timeout: 10_000 });
    await expect(warningApply).toBeDisabled();
    await log
      .getByRole("checkbox", { name: agent.proposal.warning.acknowledge })
      .check();
    await expect(warningApply).toBeEnabled();
    await warningApply.press("Enter");
    const versionTwo = page.getByRole("heading", {
      level: 2,
      name: "Strategy v2",
    });
    await expect(versionTwo).toBeVisible();
    await expect(versionTwo).toBeFocused();
    const confirmedOutcome = agent.proposal.outcomes.confirmed.replace(
      "{version, number}",
      "2",
    );
    await expect(
      log.getByText(confirmedOutcome, { exact: true }),
    ).toBeVisible();
    const confirmedProposal = log
      .locator('[data-slot="card"]')
      .filter({ hasText: confirmedOutcome });
    await expect(confirmedProposal).toHaveCount(1);
    await expect(
      confirmedProposal.getByText(
        /1\. \[positive: high\] Outbound builder — Prioritize operators who built outbound motions\./u,
      ),
    ).toBeVisible();
    await expect(
      confirmedProposal.getByText(
        /1\. \[positive: medium\] Outbound builder — Prioritize operators who built outbound motions\./u,
      ),
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByRole("heading", { level: 2, name: "Strategy v2" }),
    ).toBeVisible();
    await expect(
      log.getByText(confirmedOutcome, { exact: true }),
    ).toBeVisible();
    await expect(
      confirmedProposal.getByText(
        /1\. \[positive: high\] Outbound builder — Prioritize operators who built outbound motions\./u,
      ),
    ).toBeVisible();
    await expect(
      confirmedProposal.getByText(
        /1\. \[positive: medium\] Outbound builder — Prioritize operators who built outbound motions\./u,
      ),
    ).toBeVisible();

    const confirmedEvidence = await readStrategyFixtureEvidence(fixture);
    expect(confirmedEvidence).toMatchObject({
      agentAssistantMessageCount: 3,
      agentJobCount: 3,
      agentJobSucceededCount: 3,
      agentMemberMessageCount: 3,
      agentOutboxCount: 3,
      agentOutboxSucceededCount: 3,
      agentProposalConfirmedCount: 1,
      agentProposalCount: 2,
      agentProposalNoChangeCount: 0,
      agentProposalPendingCount: 0,
      agentProposalRejectedCount: 1,
      agentProposalStaleCount: 0,
      approvalCount: 0,
      bucketSubmissionCount: 4,
      feedbackCount: 1,
      latestApprovedStrategyVersionId: null,
      versionCount: 2,
    });
    await expect(readStrategyFixtureReadiness(fixture)).resolves.toEqual({
      approvalId: null,
      companyBrainVersionId: null,
      contentChecksum: null,
      outcome: "strategy_unapproved",
      payloadNonNullFieldCount: 0,
      roleBrainVersionId: null,
      roleId: null,
      strategyId: null,
      strategyVersionId: null,
    });

    await page
      .getByRole("button", { name: "Approve Strategy v2", exact: true })
      .click();
    const approvalDialog = page.getByRole("dialog", {
      name: "Approve Strategy v2",
    });
    await approvalDialog
      .getByLabel(
        "I reviewed Filters and Criteria and approve exact Strategy v2.",
      )
      .check();
    await approvalDialog
      .getByRole("button", { name: strategy.review.approval.approve })
      .click();
    await expect(
      page.getByText(strategy.execution.states.repairRequired.label, {
        exact: true,
      }),
    ).toBeVisible();
    const approvedEvidence = await readStrategyFixtureEvidence(fixture);
    expect(approvedEvidence).toMatchObject({
      agentAssistantMessageCount: 3,
      agentJobCount: 3,
      agentJobSucceededCount: 3,
      agentMemberMessageCount: 3,
      agentOutboxCount: 3,
      agentOutboxSucceededCount: 3,
      agentProposalConfirmedCount: 1,
      agentProposalCount: 2,
      agentProposalNoChangeCount: 0,
      agentProposalPendingCount: 0,
      agentProposalRejectedCount: 1,
      agentProposalStaleCount: 0,
      approvalCount: 1,
      bucketSubmissionCount: 4,
      feedbackCount: 1,
      versionCount: 2,
    });
    expect(approvedEvidence.latestApprovedStrategyVersionId).toBe(
      approvedEvidence.currentStrategyVersionId,
    );
    await expect(readStrategyFixtureReadiness(fixture)).resolves.toMatchObject({
      companyBrainVersionId: fixture.companyBrainVersionId,
      outcome: "ready",
      payloadNonNullFieldCount: 17,
      roleBrainVersionId: fixture.roleBrainVersionId,
      roleId: fixture.roleId,
      strategyId: fixture.strategyId,
      strategyVersionId: approvedEvidence.currentStrategyVersionId,
    });

    await composer.fill("Diagnose why the last candidate was rejected.");
    await composer.press("Control+Enter");
    await settleLatestStrategyAgentTurn(fixture.roleId, "out_of_scope_refusal");
    await expect(
      log.getByText(agent.refusal.rejectionDiagnosis.title, { exact: true }),
    ).toBeVisible({ timeout: 10_000 });
    await expect(
      log.getByText(agent.refusal.rejectionDiagnosis.description, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      log.getByRole("link", { name: agent.refusal.rejectionDiagnosis.link }),
    ).toHaveCount(0);

    await expectNoAccessibilityViolations({
      attachmentName: "strategy-agent-1280-axe-results",
      page,
      testInfo,
    });
    await testInfo.attach("strategy-agent-1280", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
    for (const viewport of [
      { height: 900, label: "768", width: 768 },
      { height: 800, label: "320", width: 320 },
    ] as const) {
      await page.setViewportSize(viewport);
      await expectNoHorizontalOverflow(page, viewport.width);
      await expectNoAccessibilityViolations({
        attachmentName: `strategy-agent-${viewport.label}-axe-results`,
        page,
        testInfo,
      });
      await testInfo.attach(`strategy-agent-${viewport.label}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
    }
  });

  test("keeps normalized no-change and Brain-stale proposals mutation-free", async ({
    page,
    syntheticSession,
  }) => {
    test.slow();
    const fixture = await createStrategyFixture(syntheticSession.ids, {
      prerequisite: "approved",
      roleStatus: "active",
    });
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await page
      .getByRole("button", { name: strategy.actions.generate, exact: true })
      .click();
    const generated = await settleLatestStrategyJob(fixture.roleId, "success");
    await page.reload();
    await expect(
      page.getByRole("heading", { level: 2, name: "Strategy v1" }),
    ).toBeVisible();

    await page
      .getByRole("button", { name: "Approve Strategy v1", exact: true })
      .click();
    const approvalDialog = page.getByRole("dialog", {
      name: "Approve Strategy v1",
    });
    await approvalDialog
      .getByLabel(
        "I reviewed Filters and Criteria and approve exact Strategy v1.",
      )
      .check();
    await approvalDialog
      .getByRole("button", { name: strategy.review.approval.approve })
      .click();
    await expect(
      page.getByText(strategy.execution.states.repairRequired.label, {
        exact: true,
      }),
    ).toBeVisible();
    const baseline = await readStrategyFixtureEvidence(fixture);
    expect(baseline).toMatchObject({
      agentAssistantMessageCount: 0,
      agentJobCount: 0,
      agentJobSucceededCount: 0,
      agentMemberMessageCount: 0,
      agentOutboxCount: 0,
      agentOutboxSucceededCount: 0,
      agentProposalConfirmedCount: 0,
      agentProposalCount: 0,
      agentProposalNoChangeCount: 0,
      agentProposalPendingCount: 0,
      agentProposalRejectedCount: 0,
      agentProposalStaleCount: 0,
      approvalCount: 1,
      bucketSubmissionCount: 1,
      currentStrategyVersionId: generated.versionId,
      feedbackCount: 0,
      latestApprovedStrategyVersionId: generated.versionId,
      versionCount: 1,
    });
    await expect(readStrategyFixtureReadiness(fixture)).resolves.toMatchObject({
      outcome: "ready",
      payloadNonNullFieldCount: 17,
      strategyVersionId: generated.versionId,
    });

    const panel = page.locator('[data-slot="strategy-agent"]');
    const composer = panel.getByRole("textbox", { name: agent.composer.label });
    const log = panel.getByRole("log", { name: agent.log.label });
    await composer.fill("Keep the current Criteria after normalization.");
    await composer.press("Control+Enter");
    await expect(
      panel.getByText(agent.turn.status.pending.title, { exact: true }),
    ).toBeVisible();
    const noChange = await settleLatestStrategyAgentTurn(
      fixture.roleId,
      "normalized_no_change",
    );
    expect(noChange).toMatchObject({
      outcome: "completed",
      proposalStatus: "no_change",
      providerRequestCount: 1,
    });
    expect(noChange.proposalId).not.toBeNull();
    await expect(
      log.getByText(agent.proposal.outcomes.noChange, { exact: true }),
    ).toBeVisible({ timeout: 10_000 });
    await expect(readStrategyFixtureEvidence(fixture)).resolves.toMatchObject({
      agentAssistantMessageCount: 1,
      agentJobCount: 1,
      agentJobSucceededCount: 1,
      agentMemberMessageCount: 1,
      agentOutboxCount: 1,
      agentOutboxSucceededCount: 1,
      agentProposalConfirmedCount: 0,
      agentProposalCount: 1,
      agentProposalNoChangeCount: 1,
      agentProposalPendingCount: 0,
      agentProposalRejectedCount: 0,
      agentProposalStaleCount: 0,
      approvalCount: 1,
      bucketSubmissionCount: 2,
      currentStrategyVersionId: generated.versionId,
      feedbackCount: 0,
      latestApprovedStrategyVersionId: generated.versionId,
      versionCount: 1,
    });

    await composer.fill("Raise early-stage experience for review.");
    await composer.press("Control+Enter");
    await expect(
      panel.getByText(agent.turn.status.pending.title, { exact: true }),
    ).toBeVisible();
    const proposed = await settleLatestStrategyAgentTurn(
      fixture.roleId,
      "proposed_change",
    );
    expect(proposed).toMatchObject({
      outcome: "completed",
      proposalStatus: "pending",
      providerRequestCount: 1,
    });
    await expect(
      log.getByRole("button", { name: agent.proposal.confirm, exact: true }),
    ).toBeVisible({ timeout: 10_000 });
    await expect(readStrategyFixtureEvidence(fixture)).resolves.toMatchObject({
      agentAssistantMessageCount: 2,
      agentJobCount: 2,
      agentJobSucceededCount: 2,
      agentMemberMessageCount: 2,
      agentOutboxCount: 2,
      agentOutboxSucceededCount: 2,
      agentProposalConfirmedCount: 0,
      agentProposalCount: 2,
      agentProposalNoChangeCount: 1,
      agentProposalPendingCount: 1,
      agentProposalRejectedCount: 0,
      agentProposalStaleCount: 0,
      approvalCount: 1,
      bucketSubmissionCount: 3,
      currentStrategyVersionId: generated.versionId,
      feedbackCount: 0,
      latestApprovedStrategyVersionId: generated.versionId,
      versionCount: 1,
    });

    const advancedRoleBrainVersionId = await advanceStrategyFixtureRoleBrain(
      fixture,
      syntheticSession.ids,
    );
    expect(advancedRoleBrainVersionId).not.toBe(fixture.roleBrainVersionId);
    await page.reload();
    await waitForLandmark(strategyHeading(page, 1));
    const staleWorkspace = workspaceMain(page);
    await expect(
      staleWorkspace.getByText(strategy.states.stale.title, { exact: true }),
    ).toBeVisible();
    await expect(
      staleWorkspace.getByText(strategy.execution.states.upstreamStale.label, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      log.getByText(agent.proposal.outcomes.derivedStale, { exact: true }),
    ).toBeVisible();
    await expect(
      log.getByRole("button", { name: agent.proposal.confirm, exact: true }),
    ).toHaveCount(0);
    await expect(
      log.getByRole("button", { name: agent.proposal.reject, exact: true }),
    ).toHaveCount(0);
    await expect(composer).toBeDisabled();
    await expect(readStrategyFixtureEvidence(fixture)).resolves.toMatchObject({
      agentAssistantMessageCount: 2,
      agentJobCount: 2,
      agentJobSucceededCount: 2,
      agentMemberMessageCount: 2,
      agentOutboxCount: 2,
      agentOutboxSucceededCount: 2,
      agentProposalConfirmedCount: 0,
      agentProposalCount: 2,
      agentProposalNoChangeCount: 1,
      agentProposalPendingCount: 1,
      agentProposalRejectedCount: 0,
      agentProposalStaleCount: 0,
      approvalCount: 1,
      bucketSubmissionCount: 3,
      currentStrategyVersionId: generated.versionId,
      feedbackCount: 0,
      latestApprovedStrategyVersionId: generated.versionId,
      versionCount: 1,
    });
    await expect(readStrategyFixtureReadiness(fixture)).resolves.toEqual({
      approvalId: null,
      companyBrainVersionId: null,
      contentChecksum: null,
      outcome: "strategy_upstream_stale",
      payloadNonNullFieldCount: 0,
      roleBrainVersionId: null,
      roleId: null,
      strategyId: null,
      strategyVersionId: null,
    });
  });

  test("keeps a failed agent request durable and retries only its exact turn", async ({
    page,
    syntheticSession,
  }) => {
    test.slow();
    const fixture = await createStrategyFixture(syntheticSession.ids, {
      prerequisite: "approved",
    });
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await page
      .getByRole("button", { name: strategy.actions.generate, exact: true })
      .click();
    await settleLatestStrategyJob(fixture.roleId, "success");
    await page.reload();

    const panel = page.locator('[data-slot="strategy-agent"]');
    const composer = panel.getByRole("textbox", { name: agent.composer.label });
    await composer.fill("Explain the current Filters.");
    await composer.press("Control+Enter");
    const failed = await settleLatestStrategyAgentTurn(fixture.roleId, {
      errorCode: "provider_refused",
      kind: "failure",
    });
    expect(failed).toMatchObject({
      assistantMessageId: null,
      outcome: "failed",
      providerRequestCount: 1,
      proposalId: null,
    });
    await expect(
      panel.getByText(agent.turn.status.failed.title, { exact: true }),
    ).toBeVisible({ timeout: 10_000 });
    await expect(
      panel.getByText("Strategy agent request failed"),
    ).toBeVisible();
    await expect(panel.getByText("provider_refused")).toHaveCount(0);

    const retry = panel.getByRole("button", {
      name: agent.actions.retry,
      exact: true,
    });
    await retry.focus();
    await retry.press("Enter");
    await expect(
      panel.getByText(agent.turn.status.pending.title, { exact: true }),
    ).toBeVisible();
    await settleLatestStrategyAgentTurn(fixture.roleId, "grounded_explanation");
    await expect(
      panel.getByText(
        "The current Strategy reflects the supplied Role context.",
      ),
    ).toBeVisible({ timeout: 10_000 });
  });
});
