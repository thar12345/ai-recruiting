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
  for (const profile of ["sending", "slack", "sourcing", "review"] as const) {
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
    ["20261010000000", "20261010000000"],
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
