import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  autonomousSourcingTargetListBuildCycleStartOutcomes,
  autonomousSourcingTargetListBuildErrorCodes,
  autonomousSourcingTargetListBuildStatuses,
  autonomousSourcingTargetListBuildTriggerKinds,
  autonomousSourcingTargetProposalConfirmationStatuses,
  autonomousSourcingTargetProposalDropCodes,
  autonomousSourcingTargetProposalKinds,
  autonomousSourcingTargetProposalMergeOutcomes,
} from "@provena/domain";

/**
 * PRO-644. The vocabulary of a target list build is written in the domain package
 * and as literals in the CHECKs of the builds and proposals tables. Nothing
 * generates one from the other, so this test reads the migration that defines each
 * check and fails when a literal differs from its tuple. Some literals are a subset
 * the tuple only partly uses (the codes a given kind or status may carry); those are
 * compared as subsets, and every tuple member must appear somewhere.
 */

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);

async function migrationDefining(needle: string): Promise<string> {
  const names = (await readdir(migrationsUrl))
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .reverse();
  for (const name of names) {
    const sql = await readFile(new URL(name, migrationsUrl), "utf8");
    if (sql.includes(needle)) return sql;
  }
  throw new Error(`No migration contains ${needle}.`);
}

/** The quoted words of the parenthesised list that follows `anchor`. */
function literalsAfter(sql: string, anchor: string): readonly string[] {
  const start = sql.indexOf(anchor);
  assert.notEqual(start, -1, `${anchor} is present`);
  const open = sql.indexOf("(", start + anchor.length - 1);
  const close = sql.indexOf(")", open);
  return Array.from(
    sql.slice(open, close).matchAll(/'([a-z_]+)'/gu),
    (match) => match[1]!,
  );
}

const tables = Promise.all([
  migrationDefining("create table app.autonomous_sourcing_target_list_builds"),
  migrationDefining("create table app.autonomous_sourcing_target_proposals"),
]);

test("the builds table accepts exactly the trigger kinds and statuses of the domain", async () => {
  const [builds] = await tables;
  assert.deepEqual(
    literalsAfter(
      builds,
      "autonomous_sourcing_target_list_builds_trigger_check check (\n    trigger_kind in (",
    ),
    [...autonomousSourcingTargetListBuildTriggerKinds],
  );
  assert.deepEqual(
    literalsAfter(
      builds,
      "autonomous_sourcing_target_list_builds_status_check check (\n    status in (",
    ),
    [...autonomousSourcingTargetListBuildStatuses],
  );
});

test("the builds table accepts exactly the error codes of the domain", async () => {
  const [builds] = await tables;
  assert.deepEqual(
    literalsAfter(
      builds,
      "autonomous_sourcing_target_list_builds_error_check check (\n    error_code is null or error_code in (",
    ),
    [...autonomousSourcingTargetListBuildErrorCodes],
  );
});

test("the builds table accepts exactly the cycle start outcomes of the domain", async () => {
  // The check is widened by the migration that adds an outcome, so the newest one that writes it holds the list.
  const builds = await migrationDefining(
    "autonomous_sourcing_target_list_builds_outcome_check check (\n    cycle_start_outcome is null or (",
  );
  assert.deepEqual(literalsAfter(builds, "and cycle_start_outcome in ("), [
    ...autonomousSourcingTargetListBuildCycleStartOutcomes,
  ]);
});

test("the proposals table accepts exactly the kinds, statuses and merge outcomes of the domain", async () => {
  const [, proposals] = await tables;
  assert.deepEqual(
    literalsAfter(
      proposals,
      "autonomous_sourcing_target_proposals_kind_check check (\n    kind in (",
    ),
    [...autonomousSourcingTargetProposalKinds],
  );
  assert.deepEqual(
    literalsAfter(
      proposals,
      "and (confirmation_status is null or confirmation_status in (",
    ),
    [...autonomousSourcingTargetProposalConfirmationStatuses],
  );
  assert.deepEqual(literalsAfter(proposals, "(merge_outcome in ("), [
    ...autonomousSourcingTargetProposalMergeOutcomes,
  ]);
});

test("every drop code of the domain is used by the proposals check and no other is", async () => {
  const [, proposals] = await tables;
  const start = proposals.indexOf(
    "autonomous_sourcing_target_proposals_drop_check check (",
  );
  const end = proposals.indexOf(");", start);
  const used = new Set(
    Array.from(
      proposals.slice(start, end).matchAll(/'([a-z_]+)'/gu),
      (match) => match[1]!,
    ),
  );
  for (const code of autonomousSourcingTargetProposalDropCodes) {
    assert.ok(used.has(code), `${code} is allowed for some kind and status`);
  }
  const allowed = new Set<string>([
    ...autonomousSourcingTargetProposalDropCodes,
    ...autonomousSourcingTargetProposalKinds,
    ...autonomousSourcingTargetProposalConfirmationStatuses,
  ]);
  for (const literal of used) {
    assert.ok(allowed.has(literal), `${literal} is a domain word`);
  }
});

test("the record door writes only drop codes of the domain", async () => {
  const sql = await migrationDefining(
    "create function private.write_autonomous_sourcing_agent_exclusion(",
  );
  const writer = sql.slice(
    sql.indexOf(
      "create function private.write_autonomous_sourcing_agent_exclusion(",
    ),
    sql.indexOf(
      "create function private.merge_autonomous_sourcing_target_list_build(",
    ),
  );
  const written = Array.from(
    writer.matchAll(/drop_value := '([a-z_]+)'/gu),
    (match) => match[1]!,
  );
  assert.ok(written.length > 0);
  for (const code of written) {
    assert.ok(
      (autonomousSourcingTargetProposalDropCodes as readonly string[]).includes(
        code,
      ),
      `${code} is a drop code`,
    );
  }
});
