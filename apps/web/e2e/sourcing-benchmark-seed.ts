import type { Page } from "@playwright/test";
import { expect } from "./authenticated-test";
import englishMessages from "../messages/en.json";
import {
  createStrategyFixture,
  readStrategyFixtureEvidence,
} from "./strategy-fixture";
import { settleLatestStrategyJob } from "./strategy-harness-client";
import { createSyntheticPendingSourcingRun } from "./sourcing-run-harness-client";
import {
  seedSourcingResultEvidence,
  seedSourcingEnrichmentEvidence,
} from "./sourcing-run-fixture";
import {
  expandBenchmarkBrainSources,
  expandBenchmarkStrategy,
  expandSourcingBenchmark,
} from "./sourcing-benchmark-fixture";
const strategy = englishMessages.Product.Role.sourcing.strategy;

export const seedSourcingBenchmark = async (
  page: Page,
  actor: { authUserId: string; memberId: string },
  size: number,
) => {
  const fixture = await createStrategyFixture(actor, {
    prerequisite: "approved",
    roleStatus: "active",
  });
  await expandBenchmarkBrainSources(fixture.roleId);
  await page.goto(`/roles/${fixture.roleId}/sourcing`);
  await expect(
    page.getByRole("button", { name: strategy.actions.generate, exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: strategy.actions.generate, exact: true })
    .click();
  await settleLatestStrategyJob(fixture.roleId, "sourcing_acceptance");
  await page.reload();
  await page
    .getByRole("button", { name: strategy.execution.repair.open })
    .click();
  const repair = page.getByRole("dialog", {
    name: strategy.execution.repair.title,
  });
  await repair
    .getByLabel(strategy.execution.repair.reasonLabel)
    .fill("Synthetic benchmark executable filter contract.");
  await repair
    .getByRole("button", { name: strategy.execution.repair.confirm })
    .click();
  await expect(
    page.getByRole("heading", { name: "Strategy v2", exact: true }),
  ).toBeVisible();
  await expandBenchmarkStrategy(fixture.roleId);
  await page.reload();
  await page
    .getByRole("button", { name: "Approve Strategy v2", exact: true })
    .click();
  const approval = page.getByRole("dialog", { name: "Approve Strategy v2" });
  await approval
    .getByLabel(
      "I reviewed Filters and Criteria and approve exact Strategy v2.",
    )
    .check();
  await approval
    .getByRole("button", { name: strategy.review.approval.approve })
    .click();
  await expect
    .poll(
      async () => (await readStrategyFixtureEvidence(fixture)).approvalCount,
    )
    .toBe(1);
  const { runId } = await createSyntheticPendingSourcingRun(
    actor,
    fixture.roleId,
    null,
    500,
  );
  await seedSourcingResultEvidence(fixture.roleId, runId);
  await seedSourcingEnrichmentEvidence(fixture.roleId, runId);
  const evidence = await expandSourcingBenchmark(fixture.roleId, runId, size);
  return { ...evidence, roleId: fixture.roleId, runId, size };
};
