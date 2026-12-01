import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { advisoryMessage, floorAdvisory } from "./schema-floor-advisory.ts";

function source(minimum: string, maximum: string, floor: string): string {
  return [
    `export const MIN_SCHEMA_REVISION = "${minimum}" as const;`,
    `export const MAX_SCHEMA_REVISION = "${maximum}" as const;`,
    `export const MINIMUM_RUNTIME_SCHEMA_REVISION = "${floor}" as const;`,
  ].join("\n");
}

const base = source("20260828111059", "20261127080900", "20261117030958");

test("a new head with an unchanged floor is an ordinary release", () => {
  const head = source("20260828111059", "20261129093717", "20261117030958");
  assert.deepEqual(floorAdvisory(base, head), { kind: "ordinary" });
  assert.equal(advisoryMessage(floorAdvisory(base, head)), null);
});

test("a floor raised to the base maximum still overlaps", () => {
  const head = source("20260828111059", "20261129093717", "20261127080900");
  assert.deepEqual(floorAdvisory(base, head), { kind: "ordinary" });
});

test("a floor raised past the base maximum requires maintenance", () => {
  const head = source("20260828111059", "20261129093717", "20261127081500");
  const advisory = floorAdvisory(base, head);
  assert.deepEqual(advisory, {
    kind: "maintenance_required",
    baseMaximum: 20261127080900,
    headFloor: 20261127081500,
  });
  assert.match(advisoryMessage(advisory) ?? "", /maintenance_required/u);
});

test("a runtime minimum past the base head also requires maintenance", () => {
  const ahead = source("20261128000000", "20261129093717", "20261117030958");
  const head = source("20260828111059", "20261127080900", "20261117030958");
  assert.equal(floorAdvisory(ahead, head).kind, "maintenance_required");
});

test("a missing or malformed source is reported, never passed", () => {
  const head = source("20260828111059", "20261129093717", "20261117030958");
  assert.deepEqual(floorAdvisory(null, head), { kind: "unreadable" });
  assert.deepEqual(floorAdvisory(base, "export const X = 1;"), {
    kind: "unreadable",
  });
  assert.match(
    advisoryMessage({ kind: "unreadable" }) ?? "",
    /check the schema floor by hand/u,
  );
});

test("the CLI compares two real commits and rejects malformed SHAs", () => {
  const head = spawnSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" });
  const sha = head.stdout.trim();
  const same = spawnSync(
    process.execPath,
    ["scripts/infrastructure/schema-floor-advisory.ts", sha, sha],
    { encoding: "utf8" },
  );
  assert.equal(same.status, 0);
  assert.match(same.stdout, /ordinary release/u);
  const bad = spawnSync(
    process.execPath,
    ["scripts/infrastructure/schema-floor-advisory.ts", "main", sha],
    { encoding: "utf8" },
  );
  assert.notEqual(bad.status, 0);
});
