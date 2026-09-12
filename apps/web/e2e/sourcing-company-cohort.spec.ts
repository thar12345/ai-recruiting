import englishMessages from "../messages/en.json";
import { expect, test } from "./authenticated-test";
import { waitForLandmark } from "./landmarks";
import {
  addSyntheticCompanyCohortRoute,
  refuseSyntheticCompanyCohortRoute,
} from "./sourcing-company-cohort-harness-client";
import {
  readSourcingRunFixtureEvidence,
  withSourcingRunCapabilityFixture,
} from "./sourcing-run-fixture";
import { createSyntheticPendingSourcingRun } from "./sourcing-run-harness-client";
import {
  createStrategyFixture,
  readStrategyFixtureEvidence,
  retireStrategyFixturePrompt,
} from "./strategy-fixture";
import { settleLatestStrategyJob } from "./strategy-harness-client";

const strategy = englishMessages.Product.Role.sourcing.strategy;
const sourcing = englishMessages.Product.Role.sourcing.live;

test.afterAll(async () => retireStrategyFixturePrompt());

test("shows a company-first route's query, frozen plan and gate-off refusal", async ({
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
    await page
      .getByRole("button", { name: strategy.actions.generate, exact: true })
      .click();
    await settleLatestStrategyJob(fixture.roleId, "success");
    await page.reload();
    await waitForLandmark(
      page.getByRole("heading", { level: 2, name: "Strategy v1" }),
    );

    await page
      .getByRole("region", { name: strategy.execution.title })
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

    await addSyntheticCompanyCohortRoute(syntheticSession.ids, fixture.roleId);
    await page.reload();
    await waitForLandmark(
      page.getByRole("heading", { level: 2, name: "Strategy v3" }),
    );
    const filtersBlock = page.getByRole("region", {
      name: strategy.blocks.filters.title,
    });
    await expect(
      filtersBlock.getByText(strategy.routes.cohort.label, { exact: true }),
    ).toBeVisible();
    await expect(
      filtersBlock.getByText(
        "People who left one of up to 2 matching companies in the last 12 months",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      filtersBlock.getByText("Company domains: synthetic-competitor.example", {
        exact: true,
      }),
    ).toBeVisible();
    await filtersBlock.locator('[data-slot="strategy-routes"]').screenshot({
      path: test.info().outputPath("cohort-strategy-routes.png"),
    });

    await page
      .getByRole("button", { name: "Approve Strategy v3", exact: true })
      .click();
    const approvalDialog = page.getByRole("dialog", {
      name: "Approve Strategy v3",
    });
    await approvalDialog
      .getByLabel(
        "I reviewed Filters and Criteria and approve exact Strategy v3.",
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
      .toMatchObject({ roleStatus: "active", runCount: 0 });

    const created = await createSyntheticPendingSourcingRun(
      syntheticSession.ids,
      fixture.roleId,
    );
    await page.reload();
    const runPanel = page.locator('[data-slot="sourcing-run-panel"]');
    const routeRows = runPanel
      .getByRole("table", { name: sourcing.routes.tableLabel })
      .getByRole("row");
    await expect(routeRows).toHaveCount(3);
    await expect(
      routeRows.nth(2).getByText("Recently left a competitor", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      routeRows
        .nth(2)
        .getByText(
          "Company-first: up to 2 companies, people who left in the last 12 months",
          { exact: true },
        ),
    ).toBeVisible();
    await expect(
      routeRows.nth(2).getByText(sourcing.routes.cohort.pending, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(routeRows.nth(1)).not.toContainText("Company-first");

    await refuseSyntheticCompanyCohortRoute(created.runId);
    await page.reload();
    await expect(
      routeRows
        .nth(2)
        .getByText(
          sourcing.routes.cohort.refusedWithReason.replace(
            "{reason}",
            sourcing.routes.cohort.refusalCodes.capability_disabled,
          ),
          { exact: true },
        ),
    ).toBeVisible();
    await expect(
      routeRows.nth(2).getByText(sourcing.routes.searchStates.refused, {
        exact: true,
      }),
    ).toBeVisible();
    await runPanel.screenshot({
      path: test.info().outputPath("cohort-run-routes-desktop.png"),
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(
      routeRows.nth(2).getByText(sourcing.routes.searchStates.refused, {
        exact: false,
      }),
    ).toBeVisible();
    await runPanel.screenshot({
      path: test.info().outputPath("cohort-run-routes-mobile.png"),
    });
  });
});
