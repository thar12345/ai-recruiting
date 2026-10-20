import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  verifySourcingProductionMaintenance,
  verifyOutreachProductionMaintenance,
} from "./verify-sourcing-production-maintenance.js";
import {
  maintenanceEnvironmentMatches,
  stagingMaintenanceSourceFromLedger,
} from "../backup/staging-maintenance-source-profile.js";

import { loadStagingBackupEnvironment } from "../../packages/config/src/staging-backup.js";

const environment = {
  ...loadStagingBackupEnvironment(),
  APP_ENV: "production",
  GITHUB_REF: "refs/heads/production-release",
  SUPABASE_PROJECT_REF: "rnhlaavrhzcjalzhsomi",
  INNGEST_ENVIRONMENT: "production",
};

test("refuses once the checked head moves past the pinned October 8 target", async () => {
  // The admission is pinned to the one reviewed production transition. A later
  // migration retires it rather than letting it admit an unreviewed target.
  let checks = 0;
  await assert.rejects(
    verifySourcingProductionMaintenance(environment, async () => {
      checks++;
    }),
    /sourcing_production_maintenance_preflight_failed/u,
  );
  assert.equal(checks, 0);
  assert.equal(
    stagingMaintenanceSourceFromLedger("20261007000000", "20261007000000"),
    "sourcing",
  );
  assert.equal(
    maintenanceEnvironmentMatches(
      "production",
      "refs/heads/production-release",
      "slack",
      environment.SUPABASE_PROJECT_REF,
    ),
    false,
  );
  assert.equal(
    maintenanceEnvironmentMatches(
      "production",
      "refs/heads/main",
      "sourcing",
      environment.SUPABASE_PROJECT_REF,
    ),
    false,
  );
  assert.equal(
    maintenanceEnvironmentMatches(
      "production",
      "refs/heads/production-release",
      "sourcing",
      "awlmdhtbmdygijyshhyp",
    ),
    false,
  );
});

test("refuses wrong environments and every open positive gate before contacting platforms", async () => {
  for (const patch of [
    { APP_ENV: "staging" },
    { GITHUB_REF: "refs/heads/main" },
    { SUPABASE_PROJECT_REF: "awlmdhtbmdygijyshhyp" },
    { INNGEST_ENVIRONMENT: "staging" },
    ...[
      "SENDING_RELEASE_ENABLED",
      "INSTANTLY_PROVIDER_EXECUTION_ENABLED",
      "SND06_INACTIVE_CAMPAIGN_ENABLED",
      "TRIAGE_REPLY_SEND_ENABLED",
      "SLACK_CLIENT_APPROVAL_ENABLED",
    ].map((name) => ({ [name]: "1" })),
  ]) {
    await assert.rejects(
      verifySourcingProductionMaintenance(
        { ...environment, ...patch },
        async () => {
          assert.fail("refused admission must not contact platforms");
        },
      ),
    );
  }
});

test("release requires a fresh successful backup, restore evidence and maintenance preflight before building", () => {
  const workflow = readFileSync(
    new URL("../../.github/workflows/deploy-production.yml", import.meta.url),
    "utf8",
  );
  const preflight = workflow.indexOf(
    "name: Verify exact Outreach maintenance boundary",
  );
  assert.ok(
    preflight > 0 &&
      preflight < workflow.indexOf("name: Build production web candidate"),
  );
  assert.match(workflow, /SOURCING_MAINTENANCE_BACKUP_RUN_ID/u);
  assert.match(workflow, /SOURCING_MAINTENANCE_RESTORE_EVIDENCE/u);
  assert.match(workflow, /--verify-outreach-contract-bridge/u);
  assert.match(workflow, /--apply-outreach-contract-bridge/u);
  assert.match(workflow, /fromdateiso8601/u);
  for (const name of [
    "prepare-production-sourcing-maintenance.yml",
    "backup-production-sourcing-maintenance.yml",
  ]) {
    const maintenance = readFileSync(
      new URL(`../../.github/workflows/${name}`, import.meta.url),
      "utf8",
    );
    assert.match(maintenance, /environment: production/u);
    assert.match(
      maintenance,
      /bash scripts\/infrastructure\/verify-production-maintenance-source.sh/u,
    );
    assert.match(maintenance, /WORKERS_DRAINED/u);
    assert.doesNotMatch(maintenance, /db:hosted:provision/u);
  }
  const admission = readFileSync(
    new URL("./verify-production-maintenance-source.sh", import.meta.url),
    "utf8",
  );
  assert.match(admission, /refs\/heads\/production-release/u);
  assert.match(admission, /git diff --exit-code/u);
});

test("retired Outreach maintenance refuses the later checked head before platform access", async () => {
  let calls = 0;
  await assert.rejects(
    verifyOutreachProductionMaintenance(environment, async () => {
      calls++;
    }),
  );
  assert.equal(calls, 0);
  const candidate = {
    ...environment,
    APP_VERSION: "a".repeat(40),
    GITHUB_REF: `refs/heads/release-candidate/${"a".repeat(40)}`,
  };
  await assert.rejects(
    verifyOutreachProductionMaintenance(candidate, async () => {
      calls++;
    }),
  );
  assert.equal(calls, 0);
  await assert.rejects(
    verifyOutreachProductionMaintenance(
      { ...candidate, APP_VERSION: "b".repeat(40) },
      async () => {
        assert.fail("mismatched candidate must not contact platforms");
      },
    ),
  );
  for (const patch of [
    { APP_ENV: "staging" },
    { GITHUB_REF: "refs/heads/main" },
    { SUPABASE_PROJECT_REF: "awlmdhtbmdygijyshhyp" },
    { INNGEST_ENVIRONMENT: "staging" },
    ...[
      "SENDING_RELEASE_ENABLED",
      "INSTANTLY_PROVIDER_EXECUTION_ENABLED",
      "SND06_INACTIVE_CAMPAIGN_ENABLED",
      "TRIAGE_REPLY_SEND_ENABLED",
      "SLACK_CLIENT_APPROVAL_ENABLED",
    ].map((name) => ({ [name]: "1" })),
  ]) {
    await assert.rejects(
      verifyOutreachProductionMaintenance(
        { ...environment, ...patch },
        async () => {
          assert.fail("refused boundary must not contact platforms");
        },
      ),
      /outreach_production_maintenance_preflight_failed/u,
    );
  }
  await assert.rejects(
    verifyOutreachProductionMaintenance(environment, async () => {
      assert.fail("retired bridge must not contact platforms");
    }),
    /outreach_production_maintenance_preflight_failed/u,
  );
});
