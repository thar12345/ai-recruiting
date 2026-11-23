import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  autonomousSourcingCompanyApprovalDefaults,
  autonomousSourcingCompanyApprovalRanges,
  autonomousSourcingPersonaRewriteReasonCodes,
  autonomousSourcingRejectClusterDefaults,
  autonomousSourcingRejectClusterRanges,
  autonomousSourcingTargetStatusReasons,
} from "@provena/domain";

/**
 * PRO-648. The target status reasons, the four quick picks a persona can act on and
 * the policy thresholds are written in the domain package and in the CHECKs, defaults
 * and helpers of the approval learning migration. Nothing generates one from the other,
 * so this test reads the newest migration that defines each and fails when it differs
 * from the domain value. A new reason or pick, or a new threshold, extends both
 * together.
 */

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);

async function newestMigrationContaining(
  ...needles: readonly string[]
): Promise<string> {
  const names = (await readdir(migrationsUrl))
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .reverse();
  for (const name of names) {
    const sql = await readFile(new URL(name, migrationsUrl), "utf8");
    if (needles.every((needle) => sql.includes(needle))) return sql;
  }
  throw new Error(`No migration contains ${needles.join(" and ")}.`);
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

/** The quoted words of the array literal that follows `anchor`, up to its `]`. */
function arrayLiteralsAfter(sql: string, anchor: string): readonly string[] {
  const start = sql.indexOf(anchor);
  assert.notEqual(start, -1, `${anchor} is present`);
  const close = sql.indexOf("]", start);
  return Array.from(
    sql.slice(start, close).matchAll(/'([a-z_]+)'/gu),
    (match) => match[1]!,
  );
}

const statusReasonCheck =
  "add constraint autonomous_sourcing_target_companies_status_reason_check check (\n    status_reason is null or status_reason in (";

test("a target company's status reason is one of the domain's, in order", async () => {
  const sql = await newestMigrationContaining(
    statusReasonCheck,
    "low_approval",
  );
  assert.deepEqual(literalsAfter(sql, statusReasonCheck), [
    ...autonomousSourcingTargetStatusReasons,
  ]);
});

test("a cycle persona's rewrite reasons are the domain's four quick picks, in the check and in the cluster helper", async () => {
  const sql = await newestMigrationContaining(
    "autonomous_sourcing_cycle_personas_rewrite_check",
  );
  const picks = [...autonomousSourcingPersonaRewriteReasonCodes];
  assert.deepEqual(
    arrayLiteralsAfter(sql, "rewrite_reason_codes <@ array["),
    picks,
    "the check allows exactly the four picks",
  );
  assert.deepEqual(
    arrayLiteralsAfter(sql, "pg_catalog.unnest(\n      array["),
    picks,
    "the cluster helper counts exactly the four picks, in the order a tie is broken",
  );
});

test("the policy thresholds default to the domain's values, inside the domain's ranges", async () => {
  const sql = await newestMigrationContaining(
    "add column company_drop_min_decisions smallint",
  );
  const drop = autonomousSourcingCompanyApprovalDefaults;
  const cluster = autonomousSourcingRejectClusterDefaults;
  const dropRanges = autonomousSourcingCompanyApprovalRanges;
  const clusterRanges = autonomousSourcingRejectClusterRanges;
  assert.ok(
    sql.includes(
      `add column company_drop_min_decisions smallint not null default ${drop.minDecisions}`,
    ),
  );
  assert.ok(
    sql.includes(
      `add column company_drop_max_approval_percent smallint not null default ${drop.maxApprovalPercent}`,
    ),
  );
  assert.ok(
    sql.includes(
      `add column persona_rewrite_min_rejects smallint not null default ${cluster.minRejects}`,
    ),
  );
  assert.ok(
    sql.includes(
      `add column persona_rewrite_share_percent smallint not null default ${cluster.sharePercent}`,
    ),
  );
  assert.ok(
    sql.includes(
      `company_drop_min_decisions between ${dropRanges.minDecisions[0]} and ${dropRanges.minDecisions[1]}\n    and company_drop_max_approval_percent between ${dropRanges.maxApprovalPercent[0]} and ${dropRanges.maxApprovalPercent[1]}\n    and persona_rewrite_min_rejects between ${clusterRanges.minRejects[0]} and ${clusterRanges.minRejects[1]}\n    and persona_rewrite_share_percent between ${clusterRanges.sharePercent[0]} and ${clusterRanges.sharePercent[1]}`,
    ),
    "the check keeps each column inside its range",
  );
  assert.ok(
    sql.includes(
      `'${drop.minDecisions}:${drop.maxApprovalPercent}:${cluster.minRejects}:${cluster.sharePercent}'`,
    ),
    "the migration checks that version 1 reads the defaults",
  );
});

test("the drop rule is strict and in integers, as the domain's", async () => {
  const sql = await newestMigrationContaining(
    "create function private.autonomous_sourcing_company_low_approval",
  );
  assert.ok(
    sql.includes(
      "p_decided >= p_min and p_approved::bigint * 100 < p_percent::bigint * p_decided",
    ),
    "decided at least the minimum, and approved times 100 under the percent of decided",
  );
});

test("the order's smoothed score is approved plus one over decided plus two, best first, after the group", async () => {
  const sql = await newestMigrationContaining(
    "create or replace function private.autonomous_sourcing_target_order",
    "autonomous_sourcing_company_approval_stats",
  );
  assert.ok(
    sql.includes(
      "ranked.group_rank nulls last,\n        ((ranked.approved_count + 1)::numeric / (ranked.decided_count + 2)) desc,\n",
    ),
    "the approval score follows the group",
  );
  assert.ok(
    sql.includes("ranked.source_ordinal nulls last, ranked.target_id)"),
    "and the position in the group and the id come last",
  );
});
