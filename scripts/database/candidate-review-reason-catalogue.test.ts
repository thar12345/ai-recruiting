import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  candidateReviewApprovalReasonCodes,
  candidateReviewApprovalReasonLabels,
  candidateReviewReasonCatalogVersion,
  candidateReviewRejectionReasonSeparator,
  candidateReviewRejectionStandardsVersion,
  candidateReviewStandardReasonCodes,
  candidateReviewStandardReasonLabels,
} from "@provena/domain";

/**
 * PRO-346. The review reason catalogue is written in the domain package and,
 * as SQL literals, in the approval and rejection doors, the two PRO-527 switch
 * doors and the review facets door. Nothing generates one from the other, so this test reads the newest
 * migration that defines each literal and fails when it differs from the
 * domain list, version or English label.
 */

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);

async function newestMigrationContaining(
  ...needles: readonly string[]
): Promise<Readonly<{ name: string; sql: string }>> {
  const names = (await readdir(migrationsUrl))
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .reverse();
  for (const name of names) {
    const sql = await readFile(new URL(name, migrationsUrl), "utf8");
    if (needles.every((needle) => sql.includes(needle))) return { name, sql };
  }
  throw new Error(`No migration contains ${needles.join(" and ")}.`);
}

function quotedList(source: string): readonly string[] {
  return Array.from(source.matchAll(/'([a-z_]+)'/gu), (match) => match[1]!);
}

function labelPairs(source: string): Readonly<Record<string, string>> {
  return Object.fromEntries(
    Array.from(
      source.matchAll(/when '([a-z_]+)' then '([^']+)'/gu),
      (match) => [match[1]!, match[2]!],
    ),
  );
}

test("the approval door's tag literal and English labels match the domain catalogue", async () => {
  const { sql } = await newestMigrationContaining(
    "create function private.approve_reviewed_candidate_unchecked(",
    "$approval_codes$",
  );
  const literal = /\$approval_codes\$([a-z_,]+)\$approval_codes\$/u.exec(sql);
  assert.ok(literal, "the approval code literal is present");
  assert.deepEqual(literal[1]!.split(","), [
    ...candidateReviewApprovalReasonCodes,
  ]);

  const labelCase =
    /case picked\.code (when 'strong_trajectory'[\s\S]*?) end,/u.exec(sql);
  assert.ok(labelCase, "the approval label case is present");
  assert.deepEqual(
    labelPairs(labelCase[1]!),
    candidateReviewApprovalReasonLabels,
  );

  assert.match(
    sql,
    new RegExp(
      `p_reason_catalog_version is distinct from ${candidateReviewReasonCatalogVersion}\\b`,
      "u",
    ),
    "the approval door requires the catalogue version the domain validates",
  );
  assert.match(
    sql,
    new RegExp(`'sourceCatalogVersion',p_reason_catalog_version`, "u"),
  );
});

test("the rejection door's standards, labels and separator match the domain catalogue", async () => {
  const { sql } = await newestMigrationContaining(
    "reject_reviewed_candidate(",
    "$rejection_codes$",
  );
  const literal = /\$rejection_codes\$([a-z_,]+)\$rejection_codes\$/u.exec(sql);
  assert.ok(literal, "the rejection standards literal is present");
  assert.deepEqual(literal[1]!.split(","), [
    ...candidateReviewStandardReasonCodes,
  ]);

  const labelCase =
    /reason_label:=case reason_code_value (when [\s\S]*?) end;/u.exec(sql);
  assert.ok(labelCase, "the rejection label case is present");
  assert.deepEqual(
    labelPairs(labelCase[1]!),
    candidateReviewStandardReasonLabels,
  );

  assert.match(
    sql,
    new RegExp(
      `reason_catalog_value is distinct from ${candidateReviewRejectionStandardsVersion}\\b`,
      "u",
    ),
    "the rejection door requires the standards version the domain validates",
  );

  const separator =
    /\$rejection_separator\$([^$]*)\$rejection_separator\$/u.exec(sql);
  assert.ok(separator, "the rejection separator literal is present");
  assert.equal(separator[1], candidateReviewRejectionReasonSeparator);
});

test("the review facets door offers the domain's rejection standards at their version", async () => {
  const { sql } = await newestMigrationContaining(
    "load_sourcing_run_review_facets(",
    "'standardCatalogVersion'",
  );
  const version = /'standardCatalogVersion',\s*(\d+)/u.exec(sql);
  assert.ok(version, "the facets standards version is present");
  assert.equal(Number(version[1]), candidateReviewRejectionStandardsVersion);
  const list = /'standards',\s*pg_catalog\.jsonb_build_array\(([^)]*)\)/u.exec(
    sql,
  );
  assert.ok(list, "the facets standards literal is present");
  assert.deepEqual(quotedList(list[1]!), [
    ...candidateReviewStandardReasonCodes,
  ]);
});

test("the switch to approved door's tag literal, labels and version match the domain catalogue", async () => {
  const { sql } = await newestMigrationContaining(
    "create function private.switch_reviewed_candidate_to_approved(",
    "$approval_codes$",
  );
  const literal = /\$approval_codes\$([a-z_,]+)\$approval_codes\$/u.exec(sql);
  assert.ok(literal, "the approval code literal is present");
  assert.deepEqual(literal[1]!.split(","), [
    ...candidateReviewApprovalReasonCodes,
  ]);
  const labelCase =
    /case picked\.code (when 'strong_trajectory'[\s\S]*?) end,/u.exec(sql);
  assert.ok(labelCase, "the approval label case is present");
  assert.deepEqual(
    labelPairs(labelCase[1]!),
    candidateReviewApprovalReasonLabels,
  );
  assert.match(
    sql,
    new RegExp(
      `p_reason_catalog_version is distinct from ${candidateReviewReasonCatalogVersion}\\b`,
      "u",
    ),
  );
  assert.match(
    sql,
    new RegExp(`'sourceCatalogVersion',p_reason_catalog_version`, "u"),
  );
});

test("the switch to rejected door's standards, labels, separator and version match the domain catalogue", async () => {
  const { sql } = await newestMigrationContaining(
    "create function private.switch_reviewed_candidate_to_rejected(",
    "$rejection_codes$",
  );
  const literal = /\$rejection_codes\$([a-z_,]+)\$rejection_codes\$/u.exec(sql);
  assert.ok(literal, "the rejection standards literal is present");
  assert.deepEqual(literal[1]!.split(","), [
    ...candidateReviewStandardReasonCodes,
  ]);
  const labelCase =
    /reason_label:=case reason_code_value (when [\s\S]*?) end;/u.exec(sql);
  assert.ok(labelCase, "the rejection label case is present");
  assert.deepEqual(
    labelPairs(labelCase[1]!),
    candidateReviewStandardReasonLabels,
  );
  assert.match(
    sql,
    new RegExp(
      `reason_catalog_value is distinct from ${candidateReviewRejectionStandardsVersion}\\b`,
      "u",
    ),
  );
  const separator =
    /\$rejection_separator\$([^$]*)\$rejection_separator\$/u.exec(sql);
  assert.ok(separator, "the rejection separator literal is present");
  assert.equal(separator[1], candidateReviewRejectionReasonSeparator);
});
