import assert from "node:assert/strict";
import test from "node:test";
import { loadStagingBackupEnvironment } from "../../packages/config/src/staging-backup.js";
import { isReviewedCandidateReviewContractBridge } from "../database/provision-hosted-database.js";
import { verifyCandidateReviewProductionMaintenance } from "./verify-sourcing-production-maintenance.js";
import {
  stagingMaintenanceSourceFromLedger,
  maintenanceEnvironmentMatches,
} from "../backup/staging-maintenance-source-profile.js";

const target = "20261012204221";
const source = "20261010000000";
const environment = {
  ...loadStagingBackupEnvironment(),
  SENDING_RELEASE_ENABLED: undefined,
  INSTANTLY_PROVIDER_EXECUTION_ENABLED: undefined,
  SND06_INACTIVE_CAMPAIGN_ENABLED: undefined,
  TRIAGE_REPLY_SEND_ENABLED: undefined,
  SLACK_CLIENT_APPROVAL_ENABLED: undefined,
  APP_ENV: "production",
  GITHUB_REF: "refs/heads/production-release",
  SUPABASE_PROJECT_REF: "rnhlaavrhzcjalzhsomi",
  INNGEST_ENVIRONMENT: "production",
};
test("retired judgement lineage refuses its once-reviewed source and forward recovery boundaries", () => {
  // The admission is pinned to the one reviewed production transition. A later
  // migration retires it rather than letting it admit an unreviewed target.
  assert.equal(
    isReviewedCandidateReviewContractBridge(source, source, target, target),
    false,
  );
  assert.equal(
    isReviewedCandidateReviewContractBridge(
      "20261012151000",
      "20261012150000",
      target,
      target,
    ),
    false,
  );
  assert.equal(
    isReviewedCandidateReviewContractBridge(target, target, target, target),
    false,
  );
  for (const [head, floor, targetHead, targetFloor] of [
    ["20261008010000", "20261008010000", target, target],
    [source, "20261009000000", target, target],
    [source, source, "20261013000000", "20261013000000"],
    [source, source, target, source],
    ["20261012150101", "20261012150000", target, target],
  ] as const)
    assert.equal(
      isReviewedCandidateReviewContractBridge(
        head,
        floor,
        targetHead,
        targetFloor,
      ),
      false,
    );
});
test("the October 10 source is preserved as a distinct maintenance snapshot profile", () => {
  assert.equal(stagingMaintenanceSourceFromLedger(source, source), "lineage");
  assert.equal(
    maintenanceEnvironmentMatches(
      "production",
      "refs/heads/production-release",
      "lineage",
      environment.SUPABASE_PROJECT_REF,
    ),
    true,
  );
  assert.equal(
    maintenanceEnvironmentMatches(
      "production",
      "refs/heads/main",
      "lineage",
      environment.SUPABASE_PROJECT_REF,
    ),
    false,
  );
});
test("production submission maintenance refuses once the checked head moves past the pinned target", async () => {
  let reads = 0;
  await assert.rejects(
    verifyCandidateReviewProductionMaintenance(environment, async () => {
      reads++;
    }),
    /candidate_review_production_maintenance_preflight_failed/u,
  );
  assert.equal(reads, 0);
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
  ])
    await assert.rejects(
      verifyCandidateReviewProductionMaintenance(
        { ...environment, ...patch },
        async () => {
          assert.fail("refused operation reached provider");
        },
      ),
    );
});

test("retired submission bridge refuses its once-reviewed Focus and forward recovery boundaries", () => {
  // The admission is pinned to the one reviewed production transition. A later
  // migration retires it rather than letting it admit an unreviewed target.
  const head = "20261014222656";
  for (const [revision, floor] of [
    ["20261012231252", "20261012204221"],
    ["20261013070000", "20261012204221"],
    ["20261013071000", "20261012204221"],
    ["20261013194934", "20261013194934"],
    ["20261013221711", "20261013194934"],
    ["20261013221715", "20261013221715"],
    ["20261014175208", "20261013221715"],
    [head, head],
  ])
    assert.equal(
      isReviewedCandidateReviewContractBridge(revision!, floor!, head, head),
      false,
    );
  for (const [revision, floor, targetHead, targetFloor] of [
    ["20261012220000", "20261012204221", head, head],
    ["20261012231252", "20261012231252", head, head],
    ["20261013194935", "20261013194934", head, head],
    ["20261012231252", "20261012204221", "20261015000000", "20261015000000"],
    [head, head, head, "20261013221715"],
  ])
    assert.equal(
      isReviewedCandidateReviewContractBridge(
        revision!,
        floor!,
        targetHead!,
        targetFloor!,
      ),
      false,
    );
});
