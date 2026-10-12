import assert from "node:assert/strict";
import test from "node:test";

import type { Client } from "pg";

import {
  collectProtectedAttributeRuleUsage,
  parseProtectedAttributeReportArguments,
  rollupByCompany,
  rollupByRole,
  summarizeProtectedAttributeRuleUsage,
  type ProtectedAttributeUsageRow,
} from "./sourcing-protected-attribute-report.js";

const companyA = "00000000-0000-4000-8000-000000000a01";
const companyB = "00000000-0000-4000-8000-000000000b01";

function row(
  overrides: Partial<ProtectedAttributeUsageRow>,
): ProtectedAttributeUsageRow {
  return {
    approveCount: 0,
    companyId: companyA,
    completedRunCount: 0,
    decisionCount: 0,
    evidencedResultCount: 0,
    hasEstimatedAge: false,
    hasInferredGender: true,
    latestDecidedAt: null,
    rejectCount: 0,
    resultCount: 0,
    roleId: "role-1",
    runCount: 0,
    strategyId: "strategy-1",
    strategyVersionId: "version-1",
    versionCreatedAt: "2026-10-12T00:00:00.000Z",
    ...overrides,
  };
}

function doorRow(index: number): Record<string, unknown> {
  return {
    approve_count: 1,
    company_id: companyA,
    completed_run_count: 1,
    decision_count: 2,
    evidenced_result_count: 2,
    has_estimated_age: false,
    has_inferred_gender: true,
    latest_decided_at: null,
    reject_count: 1,
    result_count: 3,
    role_id: "role-1",
    run_count: 1,
    strategy_id: "strategy-1",
    strategy_version_id: `version-${index}`,
    version_created_at: new Date("2026-10-12T00:00:00.000Z"),
  };
}

function fakeClient(
  pages: readonly (readonly Record<string, unknown>[])[],
): Client & {
  readonly calls: { parameters: readonly unknown[]; sql: string }[];
} {
  const calls: { parameters: readonly unknown[]; sql: string }[] = [];
  return {
    calls,
    query: async (sql: string, parameters: readonly unknown[] = []) => {
      calls.push({ parameters, sql });
      return { rows: pages[calls.length - 1] ?? [] };
    },
  } as unknown as Client & { calls: typeof calls };
}

test("pages the door by keyset and stops on a short page", async () => {
  const full = Array.from({ length: 500 }, (_, index) => doorRow(index));
  const worker = fakeClient([full, [doorRow(500)]]);
  const rows = await collectProtectedAttributeRuleUsage(worker, {
    companyId: companyA,
    since: "2026-10-01T00:00:00.000Z",
  });
  assert.equal(rows.length, 501);
  assert.equal(worker.calls.length, 2);
  assert.match(
    worker.calls[0]!.sql,
    /private\.load_protected_attribute_rule_usage/u,
  );
  assert.deepEqual(worker.calls[0]!.parameters, [
    companyA,
    "2026-10-01T00:00:00.000Z",
    500,
    null,
  ]);
  assert.equal(worker.calls[1]!.parameters[3], "version-499");
});

test("reads no rows without a second call", async () => {
  const worker = fakeClient([[]]);
  assert.deepEqual(
    await collectProtectedAttributeRuleUsage(worker, {
      companyId: null,
      since: null,
    }),
    [],
  );
  assert.equal(worker.calls.length, 1);
});

test("refuses a door row with an unexpected column type", async () => {
  const worker = fakeClient([[{ ...doorRow(1), run_count: "1" }]]);
  await assert.rejects(
    collectProtectedAttributeRuleUsage(worker, {
      companyId: null,
      since: null,
    }),
  );
});

test("summarizes distinct Roles and Companies and sums the counts", () => {
  const rows = [
    row({
      approveCount: 1,
      decisionCount: 2,
      evidencedResultCount: 2,
      rejectCount: 1,
      resultCount: 3,
      runCount: 1,
      completedRunCount: 1,
      strategyVersionId: "version-1",
    }),
    row({
      companyId: companyB,
      hasEstimatedAge: true,
      hasInferredGender: false,
      roleId: "role-2",
      strategyVersionId: "version-2",
    }),
    row({
      hasEstimatedAge: true,
      roleId: "role-1",
      strategyVersionId: "version-3",
    }),
  ];
  assert.deepEqual(summarizeProtectedAttributeRuleUsage(rows), {
    approvals: 1,
    companies: 2,
    completedRuns: 1,
    decisions: 2,
    evidencedResults: 2,
    rejections: 1,
    results: 3,
    roles: 2,
    runs: 1,
    versions: 3,
    versionsWithEstimatedAge: 2,
    versionsWithInferredGender: 2,
  });
  assert.deepEqual(rollupByCompany(rows), [
    {
      decisions: 2,
      id: companyA,
      versions: 2,
      withEstimatedAge: 1,
      withInferredGender: 2,
    },
    {
      decisions: 0,
      id: companyB,
      versions: 1,
      withEstimatedAge: 1,
      withInferredGender: 0,
    },
  ]);
  assert.deepEqual(
    rollupByRole(rows).map((rollup) => [rollup.id, rollup.versions]),
    [
      ["role-1", 2],
      ["role-2", 1],
    ],
  );
});

test("empty rows yield zero totals", () => {
  assert.deepEqual(summarizeProtectedAttributeRuleUsage([]), {
    approvals: 0,
    companies: 0,
    completedRuns: 0,
    decisions: 0,
    evidencedResults: 0,
    rejections: 0,
    results: 0,
    roles: 0,
    runs: 0,
    versions: 0,
    versionsWithEstimatedAge: 0,
    versionsWithInferredGender: 0,
  });
  assert.deepEqual(rollupByCompany([]), []);
});

test("parses a company uuid and an ISO since, and refuses anything else", () => {
  assert.deepEqual(parseProtectedAttributeReportArguments([]), {
    companyId: null,
    since: null,
  });
  assert.deepEqual(
    parseProtectedAttributeReportArguments([
      "--since",
      "2026-10-01T00:00:00Z",
      "--company",
      companyA.toUpperCase(),
    ]),
    { companyId: companyA, since: "2026-10-01T00:00:00.000Z" },
  );
  for (const bad of [
    ["--since", "yesterday"],
    ["--since", "2026-10-01"],
    ["--company", "acme-corp"],
    ["--company"],
    ["--company", companyA, "--company", companyB],
    ["--unknown", "x"],
  ])
    assert.equal(parseProtectedAttributeReportArguments(bad), null);
});
