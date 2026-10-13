import assert from "node:assert/strict";
import test from "node:test";
import {
  maintenanceEnvironmentMatches,
  stagingMaintenanceSourceFromLedger,
  stagingMaintenanceSourceProfile,
  stagingMaintenanceSources,
} from "./staging-maintenance-source-profile.js";

test("review source pins the hosted October 8 contract without changing older profiles", () => {
  assert.deepEqual(stagingMaintenanceSources.review, {
    head: "20261008010000",
    floor: "20261008010000",
    webMinimum: "20261008010000",
    workerMinimum: "20261008010000",
  });
  for (const profile of [
    "sending",
    "slack",
    "sourcing",
    "review",
    "lineage",
    "judgement",
  ] as const) {
    assert.equal(stagingMaintenanceSourceProfile(profile), profile);
    const source = stagingMaintenanceSources[profile];
    assert.equal(
      stagingMaintenanceSourceFromLedger(source.head, source.floor),
      profile,
    );
  }
  assert.equal(stagingMaintenanceSources.sourcing.head, "20261007000000");
  for (const [head, floor] of [
    ["20261008010000", "20261008000000"],
    ["20261009000000", "20261009000000"],
  ])
    assert.throws(() => stagingMaintenanceSourceFromLedger(head!, floor!));
});

test("review maintenance requires each hosted environment's pinned branch and project", () => {
  assert.equal(
    maintenanceEnvironmentMatches(
      "production",
      "refs/heads/production-release",
      "review",
      "rnhlaavrhzcjalzhsomi",
    ),
    true,
  );
  assert.equal(
    maintenanceEnvironmentMatches(
      "staging",
      "refs/heads/main",
      "review",
      "awlmdhtbmdygijyshhyp",
    ),
    true,
  );
  for (const [environment, ref, project] of [
    ["production", "refs/heads/main", "rnhlaavrhzcjalzhsomi"],
    ["production", "refs/heads/production-release", "awlmdhtbmdygijyshhyp"],
    ["staging", "refs/heads/production-release", "awlmdhtbmdygijyshhyp"],
    ["staging", "refs/heads/main", "rnhlaavrhzcjalzhsomi"],
    ["local", "refs/heads/main", "awlmdhtbmdygijyshhyp"],
  ])
    assert.equal(
      maintenanceEnvironmentMatches(environment, ref, "review", project),
      false,
    );
});

test("completed judgement recovery pins the current schema and refuses a different floor or target", () => {
  assert.equal(
    stagingMaintenanceSourceFromLedger("20261012204221", "20261012204221"),
    "judgement",
  );
  assert.deepEqual(stagingMaintenanceSources.judgement, {
    head: "20261012204221",
    floor: "20261012204221",
    webMinimum: "20261012204221",
    workerMinimum: "20261012204221",
  });
  for (const [head, floor] of [
    ["20261012204221", "20261012150000"],
    ["20261013000000", "20261013000000"],
  ])
    assert.throws(() => stagingMaintenanceSourceFromLedger(head!, floor!));
  assert.equal(
    maintenanceEnvironmentMatches(
      "production",
      "refs/heads/production-release",
      "judgement",
      "rnhlaavrhzcjalzhsomi",
    ),
    true,
  );
  assert.equal(
    maintenanceEnvironmentMatches(
      "production",
      "refs/heads/main",
      "judgement",
      "rnhlaavrhzcjalzhsomi",
    ),
    false,
  );
  assert.equal(
    maintenanceEnvironmentMatches(
      "production",
      "refs/heads/production-release",
      "judgement",
      "awlmdhtbmdygijyshhyp",
    ),
    false,
  );
});
