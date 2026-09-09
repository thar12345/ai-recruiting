import englishMessages from "../messages/en.json";
import { expect, test } from "./authenticated-test";
import { waitForLandmark } from "./landmarks";
import {
  createStrategyFixture,
  readStrategyFixtureEvidence,
} from "./strategy-fixture";
import { settleLatestStrategyJob } from "./strategy-harness-client";
import {
  readSourcingRunFixtureEvidence,
  seedSourcingResultEvidence,
  withSourcingRunCapabilityFixture,
} from "./sourcing-run-fixture";
import { createSyntheticPendingSourcingRun } from "./sourcing-run-harness-client";

const strategy = englishMessages.Product.Role.sourcing.strategy;
const sourcing = englishMessages.Product.Role.sourcing.live;
const surface = englishMessages.Product.Role.sourcing.surface;

test("activates a prepared Draft, refuses unavailable execution, and reloads a persisted pending Run", async ({
  page,
  syntheticSession,
}) => {
  test.slow();
  await withSourcingRunCapabilityFixture(async () => {
    const fixture = await createStrategyFixture(syntheticSession.ids, {
      prerequisite: "approved",
      roleStatus: "draft",
    });
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    const resultsPanel = page.locator('[data-slot="sourcing-results-panel"]');
    await expect(
      resultsPanel.getByRole("heading", { level: 2, name: surface.title }),
    ).toBeVisible();
    await expect(
      resultsPanel.getByText(surface.empty.title, { exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: strategy.actions.generate, exact: true })
      .click();
    await settleLatestStrategyJob(fixture.roleId, "success");
    await page.reload();
    await waitForLandmark(
      page.getByRole("heading", { level: 2, name: "Strategy v1" }),
    );

    const execution = page.getByRole("region", {
      name: strategy.execution.title,
    });
    await execution
      .getByRole("button", { name: strategy.execution.repair.open })
      .click();
    const repairDialog = page.getByRole("dialog", {
      name: strategy.execution.repair.title,
    });
    await repairDialog
      .getByLabel(strategy.execution.repair.reasonLabel)
      .fill("Use the reviewed executable Filters contract for this Role");
    await repairDialog
      .getByRole("button", { name: strategy.execution.repair.confirm })
      .click();
    await expect(
      page.getByRole("heading", { level: 2, name: "Strategy v2" }),
    ).toBeVisible();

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
    await expect
      .poll(
        async () => (await readStrategyFixtureEvidence(fixture)).approvalCount,
      )
      .toBe(1);
    await page.reload();
    await waitForLandmark(
      page.getByRole("heading", {
        exact: true,
        level: 2,
        name: sourcing.title,
      }),
    );

    await page.getByRole("button", { name: sourcing.activation.open }).click();
    const activationDialog = page.getByRole("dialog", {
      name: sourcing.activation.dialogTitle,
    });
    await activationDialog
      .getByLabel(sourcing.activation.timeZoneLabel)
      .fill("America/Toronto");
    await activationDialog
      .getByRole("button", { name: sourcing.activation.confirm })
      .click();
    await expect
      .poll(async () => readSourcingRunFixtureEvidence(fixture.roleId))
      .toMatchObject({
        executeJobCount: 0,
        executeOutboxCount: 0,
        roleStatus: "active",
        roleTimeZone: "America/Toronto",
        runCount: 0,
      });
    await expect(
      page.getByRole("button", { name: sourcing.request.open }),
    ).toBeDisabled();
    await expect(
      page.getByText(sourcing.executionUnavailable.title, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(sourcing.request.scoringUnavailable, { exact: true }),
    ).toBeVisible();

    const created = await createSyntheticPendingSourcingRun(
      syntheticSession.ids,
      fixture.roleId,
    );
    expect(created).toMatchObject({ runNumber: 1 });
    await expect(
      readSourcingRunFixtureEvidence(fixture.roleId),
    ).resolves.toMatchObject({
      executeJobCount: 1,
      executeOutboxCount: 1,
      roleStatus: "active",
      runCount: 1,
    });

    await page.reload();
    const runPanel = page.locator('[data-slot="sourcing-run-panel"]');
    await expect(runPanel.getByText("Run 1", { exact: true })).toBeVisible();
    await expect(
      runPanel.getByText(sourcing.statuses.queued, { exact: true }),
    ).toBeVisible();
    await expect(runPanel.getByText("300", { exact: true })).toBeVisible();
    await expect(
      runPanel.getByText(sourcing.summary.progressTitle, { exact: true }),
    ).toBeVisible();
    await expect(
      runPanel.getByText(
        sourcing.summary.generationValue.replace("{number, number}", "1"),
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      runPanel.getByText(sourcing.summary.costTitle, { exact: true }),
    ).toBeVisible();
    await expect(
      runPanel.getByRole("button", { name: sourcing.request.active }),
    ).toBeDisabled();
    await expect(
      runPanel.getByRole("button", { name: sourcing.lifecycle.retry.open }),
    ).toBeDisabled();
    await expect(
      runPanel.getByRole("button", { name: sourcing.lifecycle.close.open }),
    ).toBeDisabled();
    await runPanel
      .getByRole("button", { name: sourcing.lifecycle.cancelRun.open })
      .click();
    const cancelRunDialog = page.getByRole("dialog", {
      name: sourcing.lifecycle.cancelRun.title,
    });
    await cancelRunDialog
      .getByLabel(sourcing.lifecycle.reasonLabel)
      .fill("Check the reviewed cancellation boundary without submitting");
    await expect(
      cancelRunDialog.getByRole("button", {
        name: sourcing.lifecycle.cancelRun.confirm,
      }),
    ).toBeEnabled();
    await cancelRunDialog
      .getByRole("button", { name: sourcing.cancel, exact: true })
      .click();
    await expect(cancelRunDialog).not.toBeVisible();
    await expect(
      readSourcingRunFixtureEvidence(fixture.roleId),
    ).resolves.toMatchObject({ runCount: 1 });
    await expect(
      runPanel.getByText(sourcing.polling, { exact: true }),
    ).toBeVisible();
    await expect(
      resultsPanel.getByText(surface.run.replace("{number, number}", "1"), {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      resultsPanel.getByText(surface.pending.title, { exact: true }),
    ).toBeVisible();

    const evidence = await seedSourcingResultEvidence(
      fixture.roleId,
      created.runId,
    );
    await page.reload();
    await expect(
      page.getByRole("heading", {
        level: 2,
        name: englishMessages.Product.Role.sourcing.history.title,
      }),
    ).toBeVisible();
    await expect(resultsPanel.getByText(evidence.tierOneName)).toBeVisible();
    await expect(resultsPanel.getByText(evidence.limitedName)).toBeVisible();
    const tierThree = resultsPanel.getByText(evidence.ordinaryTierThreeName);
    await expect(tierThree).toBeHidden();
    await resultsPanel
      .getByText(
        englishMessages.Product.Role.sourcing.surface.groups.tierThree.replace(
          "{count, number}",
          "1",
        ),
        { exact: true },
      )
      .click();
    await expect(tierThree).toBeVisible();

    await resultsPanel
      .getByRole("link", { name: surface.review, exact: true })
      .click();
    await expect(page).toHaveURL(
      new RegExp(
        `/roles/${fixture.roleId}/review\\?runId=${created.runId}$`,
        "u",
      ),
    );
    const tierOneReview = page
      .locator("[data-result-id]")
      .filter({ hasText: evidence.tierOneName });
    await expect(tierOneReview).toHaveCount(1);
    await expect(tierOneReview.getByText(evidence.tierOneName)).toBeVisible();
    await expect(
      page.getByText("Strong persisted outbound evidence."),
    ).toBeVisible();
    await expect(
      tierOneReview.getByText("employment.current.0.title", { exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Approve" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Reject" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Skip" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: /LinkedIn/u })).toHaveCount(0);
    await expect(
      page.getByRole("link", {
        name: englishMessages.Product.Role.sourcing.review.back.replace(
          "{run, number}",
          "1",
        ),
      }),
    ).toHaveAttribute(
      "href",
      `/roles/${fixture.roleId}/sourcing?runId=${created.runId}&resultsPage=1`,
    );
  });
});
