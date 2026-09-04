import { randomUUID } from "node:crypto";

import type { Locator, Page } from "@playwright/test";
import {
  renderStrategyCriteriaV1,
  renderStrategyFiltersV1,
} from "@provena/domain";
import { syntheticStrategyContent } from "@provena/testkit";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { expect, test } from "./authenticated-test";
import {
  createStrategyFixture,
  readStrategyFixtureEvidence,
  retireStrategyFixturePrompt,
} from "./strategy-fixture";
import {
  settleLatestStrategyAgentTurn,
  settleLatestStrategyJob,
} from "./strategy-harness-client";

const strategy = englishMessages.Product.Role.sourcing.strategy;
const agent = strategy.agent;
const preview = englishMessages.Product.Role.sourcing.preview;

async function expectNoHorizontalOverflow(
  page: Page,
  viewportWidth: number,
): Promise<void> {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(viewportWidth);
}

async function expectPreviewIsStatic(page: Page): Promise<void> {
  const sample = page.locator('[data-slot="sourcing-preview"]');
  await expect(
    sample.getByRole("heading", { name: preview.title, exact: true }),
  ).toBeVisible();
  await expect(
    sample.getByText(preview.description, { exact: true }),
  ).toBeVisible();
  await expect(
    sample.getByText(preview.disabledReason, { exact: true }),
  ).toBeVisible();
  await expect(sample.locator("form")).toHaveCount(0);
  await expect(sample.locator("a[href]")).toHaveCount(0);

  const controls = sample.locator(
    'button, input:not([aria-hidden="true"]), textarea, select',
  );
  expect(await controls.count()).toBeGreaterThan(0);
  const controlDescription = `${preview.description} ${preview.disabledReason}`;
  for (let index = 0; index < (await controls.count()); index += 1) {
    await expect(controls.nth(index)).toBeDisabled();
    await expect(controls.nth(index)).toHaveAccessibleDescription(
      controlDescription,
    );
  }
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

async function expectNoBoxOverlap(
  first: Locator,
  second: Locator,
): Promise<void> {
  const [firstBox, secondBox] = await Promise.all([
    first.boundingBox(),
    second.boundingBox(),
  ]);
  expect(firstBox).not.toBeNull();
  expect(secondBox).not.toBeNull();
  const overlaps =
    (firstBox?.x ?? 0) < (secondBox?.x ?? 0) + (secondBox?.width ?? 0) &&
    (firstBox?.x ?? 0) + (firstBox?.width ?? 0) > (secondBox?.x ?? 0) &&
    (firstBox?.y ?? 0) < (secondBox?.y ?? 0) + (secondBox?.height ?? 0) &&
    (firstBox?.y ?? 0) + (firstBox?.height ?? 0) > (secondBox?.y ?? 0);
  expect(overlaps).toBe(false);
}

test.describe("persisted Strategy workspace", () => {
  test.afterAll(async () => retireStrategyFixturePrompt());

  test("queues and renders exact fake-generated Strategy truth with a static A5 preview", async ({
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
    await expect(page.getByText(fixture.roleBrainVersionId)).toBeVisible();
    await expect(page.getByText(fixture.companyBrainVersionId)).toBeVisible();
    await expectPreviewIsStatic(page);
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
    await expect(versionHeading).toBeVisible({ timeout: 10_000 });
    await expect(versionHeading).toBeFocused();

    const filters = page.getByRole("region", {
      name: strategy.blocks.filters.title,
    });
    const criteria = page.getByRole("region", {
      name: strategy.blocks.criteria.title,
    });
    await expect(filters).toContainText(
      renderStrategyFiltersV1(syntheticStrategyContent.filters),
    );
    await expect(criteria).toContainText(
      renderStrategyCriteriaV1(syntheticStrategyContent.criteria),
    );
    await expectBlocksBesideEachOther(filters, criteria);
    await expect(page.getByText(fixture.strategyId)).toBeVisible();
    await expect(page.getByText(fixture.promptVersionId)).toBeVisible();
    await expect(
      page.getByText(fixture.promptProvider, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(fixture.promptModel, { exact: true }),
    ).toBeVisible();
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
    await expectPreviewIsStatic(page);
    await expect(readStrategyFixtureEvidence(fixture)).resolves.toEqual({
      aiRunCount: 1,
      aiRunSourceCount: 2,
      approvalCount: 0,
      bucketSubmissionCount: 1,
      criterionCount: 3,
      feedbackCount: 0,
      jobCount: 1,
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
      if (viewport.width === 320) {
        const sample = page.locator('[data-slot="sourcing-preview"]');
        await expectNoBoxOverlap(
          sample.getByRole("heading", { name: preview.title, exact: true }),
          sample.getByText(preview.badge, { exact: true }).first(),
        );
      }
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
    await expect(page.getByText(strategy.states.failed.title)).toBeVisible();
    await expect(
      page.getByText("provider_refused", { exact: true }),
    ).toBeVisible();

    const retry = page.getByRole("button", {
      name: strategy.actions.retry,
      exact: true,
    });
    await retry.focus();
    await retry.press("Enter");
    await expect(page.getByText(strategy.states.retrying.title)).toBeVisible();
    await page.reload();
    await expect(page.getByText(strategy.states.retrying.title)).toBeVisible();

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
      page.getByText(strategy.states.generatedUnreviewed.label, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByText(strategy.states.generatedUnreviewed.description, {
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
      page.getByText(strategy.review.a5.readyLabel, { exact: true }),
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByText(strategy.review.a5.readyLabel, { exact: true }),
    ).toBeVisible();
    await expect(readStrategyFixtureEvidence(fixture)).resolves.toMatchObject({
      approvalCount: 1,
      feedbackCount: 1,
      versionCount: 2,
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
    page.once("dialog", (dialog) => dialog.accept());
    await hardDialog
      .getByRole("button", {
        name: strategy.review.editor.removeHard,
        exact: true,
      })
      .click();
    await hardDialog
      .getByLabel(strategy.review.edit.reasonLabel)
      .fill("Current Account Executive title is no longer disqualifying");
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
      page.getByText(strategy.review.a5.notReadyLabel, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Approve Strategy v3", exact: true }),
    ).toBeEnabled();
    await expect(readStrategyFixtureEvidence(fixture)).resolves.toMatchObject({
      approvalCount: 1,
      feedbackCount: 2,
      versionCount: 3,
    });
  });

  test("keeps locked, inactive, and unknown Role routes distinct", async ({
    page,
    syntheticSession,
  }) => {
    const locked = await createStrategyFixture(syntheticSession.ids, {
      prerequisite: "unapproved",
    });
    await page.goto(`/roles/${locked.roleId}/sourcing`);
    await expect(
      page.getByText(strategy.unavailable.roleBrainTitle, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: strategy.actions.generate }),
    ).toHaveCount(0);

    const inactive = await createStrategyFixture(syntheticSession.ids, {
      prerequisite: "approved",
      roleStatus: "archived",
    });
    await page.goto(`/roles/${inactive.roleId}/sourcing`);
    await expect(
      page.getByText(strategy.unavailable.inactiveTitle, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: strategy.actions.generate }),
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
    await expect(panel.getByText("Error code: provider_refused")).toBeVisible();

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
