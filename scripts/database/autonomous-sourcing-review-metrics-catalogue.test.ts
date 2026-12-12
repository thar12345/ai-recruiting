import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  autonomousSourcingReviewDwellMaxMs,
  autonomousSourcingReviewMetricsSplits,
  autonomousSourcingReviewMetricsWindows,
  autonomousSourcingSignalBuckets,
  autonomousSourcingTargetSourceGroups,
  autonomousSourcingVerdicts,
} from "@provena/domain";

/**
 * PRO-660. The review metrics door writes the vocabulary of its document as literals: the
 * split modes and windows it accepts, the verdict, company group and signal bucket rows it
 * always returns (in the order the page shows them), and the one hour its dwell times are
 * clamped to. Nothing generates one from the other, so this test reads the newest migration
 * that defines the door and fails when a literal differs from the domain's value. A new
 * split, window, group, signal kind or verdict extends the migration and the domain together.
 * A later migration that patches the signal literal in place states the text it replaces and
 * its replacement, and the literal in force is the defining one with those patches applied.
 */

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);

async function doorDefinition(): Promise<string> {
  const names = (await readdir(migrationsUrl))
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .reverse();
  for (const name of names) {
    const sql = await readFile(new URL(name, migrationsUrl), "utf8");
    if (
      sql.includes(
        "create function private.load_autonomous_sourcing_review_metrics(",
      )
    ) {
      return sql;
    }
  }
  throw new Error("No migration defines the review metrics door.");
}

/** The signal literal in force: the defining one, with every later patch of it applied in order. */
async function signalsInForce(): Promise<readonly string[]> {
  const defining = await doorDefinition();
  let list = listLiteral(defining, "signals").join(",");
  const names = (await readdir(migrationsUrl))
    .filter((name) => name.endsWith(".sql"))
    .sort();
  for (const name of names) {
    const sql = await readFile(new URL(name, migrationsUrl), "utf8");
    if (sql === defining) continue;
    for (const patch of sql.matchAll(
      /\$old\$([a-z_,]+)\$signals\$\$old\$,\s*\$new\$([a-z_,]+)\$signals\$\$new\$/gu,
    )) {
      const [, old, replacement] = patch;
      if (list.endsWith(old!)) {
        list = `${list.slice(0, list.length - old!.length)}${replacement!}`;
      }
    }
  }
  return list.split(",");
}

function listLiteral(sql: string, tag: string): readonly string[] {
  const found = new RegExp(`\\$${tag}\\$([a-z_,]+)\\$${tag}\\$`, "u").exec(sql);
  assert.ok(found, `the ${tag} literal is present`);
  return found[1]!.split(",");
}

test("the door accepts exactly the domain's split modes", async () => {
  const sql = await doorDefinition();
  const found = /p_split not in \(((?:'[a-z_]+',?\s*)+)\)/u.exec(sql);
  assert.ok(found, "the split check is present");
  assert.deepEqual(
    Array.from(found[1]!.matchAll(/'([a-z_]+)'/gu), (match) => match[1]!),
    [...autonomousSourcingReviewMetricsSplits],
  );
});

test("the door accepts exactly the domain's day windows", async () => {
  const sql = await doorDefinition();
  const found = /p_window_days not in \(([0-9, ]+)\)/u.exec(sql);
  assert.ok(found, "the window check is present");
  assert.deepEqual(
    found[1]!.split(",").map((day) => Number(day.trim())),
    autonomousSourcingReviewMetricsWindows.filter((window) => window !== "all"),
  );
});

test("the verdict rows are the verdicts that reach the queue, in the domain's order", async () => {
  const sql = await doorDefinition();
  assert.deepEqual(
    listLiteral(sql, "verdicts"),
    autonomousSourcingVerdicts.filter((verdict) => verdict !== "no"),
  );
});

test("the company group rows are the domain's source groups, in order", async () => {
  const sql = await doorDefinition();
  assert.deepEqual(listLiteral(sql, "groups"), [
    ...autonomousSourcingTargetSourceGroups,
  ]);
});

test("the signal rows are the kinds and then none and untracked", async () => {
  assert.deepEqual(await signalsInForce(), [
    ...autonomousSourcingSignalBuckets,
  ]);
});

test("the clamped dwell time is the domain's dwell maximum", async () => {
  const sql = await doorDefinition();
  const found = /original_dwell_ms = (\d+)/u.exec(sql);
  assert.ok(found, "the clamped count is present");
  assert.equal(Number(found[1]), autonomousSourcingReviewDwellMaxMs);
});

test("the search kinds check accepts the kinds the signal rows list", async () => {
  const names = (await readdir(migrationsUrl))
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .reverse();
  let sql: string | undefined;
  for (const name of names) {
    const contents = await readFile(new URL(name, migrationsUrl), "utf8");
    if (contents.includes("autonomous_sourcing_searches_market_kinds_check")) {
      sql = contents;
      break;
    }
  }
  assert.ok(sql, "a migration defines the searches kinds check");
  const found =
    /autonomous_sourcing_searches_market_kinds_check check \(\s*market_signal_kinds is null\s*or market_signal_kinds <@ array\[([^\]]+)\]/u.exec(
      sql,
    );
  assert.ok(found, "the kinds check is present");
  assert.deepEqual(
    Array.from(found[1]!.matchAll(/'([a-z_]+)'/gu), (match) => match[1]!),
    autonomousSourcingSignalBuckets.slice(0, -2),
  );
});
