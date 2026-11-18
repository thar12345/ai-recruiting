import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { createTrainingDatasetPseudonymizer } from "@provena/domain";
import type { Client } from "pg";

import {
  assertCoverageReport,
  assertDisposableLocalDatabase,
  assertSeededBundle,
  hiddenSamplesBySource,
  parseTrainingExportCheckArguments,
  runTrainingExportCheckCli,
  trainingExportCheckFailure,
  trainingExportCheckUsage,
} from "./check-training-export.js";
import {
  trainingDatasetDryRunPseudonymKey,
  trainingDatasetHmac,
} from "./pseudonym-key.js";

const pseudonymize = createTrainingDatasetPseudonymizer(
  trainingDatasetHmac(trainingDatasetDryRunPseudonymKey),
);

function uuid(n: number): string {
  return `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
}

const seed = {
  runs: [
    {
      approvedResultId: uuid(1),
      company: "allowed",
      decisionIds: [uuid(0x11), uuid(0x12)],
      provider: "crust",
      roleId: uuid(2),
      runId: uuid(3),
      source: "crust_search",
      strategyVersionId: uuid(4),
    },
    {
      approvedResultId: uuid(5),
      company: "allowed",
      decisionIds: [uuid(0x21), uuid(0x22), uuid(0x23)],
      provider: "exa",
      roleId: uuid(6),
      runId: uuid(7),
      source: "exa_search",
      strategyVersionId: uuid(8),
    },
    {
      approvedResultId: uuid(9),
      company: "denied",
      decisionIds: [uuid(0x31)],
      provider: "exa",
      roleId: uuid(10),
      runId: uuid(11),
      source: "exa_search",
      strategyVersionId: uuid(12),
    },
  ],
} as const;

type Row = Record<string, unknown>;
type Bundle = Record<string, Row[]>;

const rowCounts = {
  files: { "tables/decisions.jsonl": 5, "tables/profiles.jsonl": 2 },
  projectionVersionMismatch: 0,
  rootIncompleteDecisions: 0,
};

function validBundle(): Bundle {
  const v2 = { schemaVersion: 2, view: "table" };
  const v3 = {
    promptVersionId: "a".repeat(32),
    schemaVersion: 3,
    turnId: "b".repeat(32),
    view: "chat",
  };
  const v5 = {
    promptVersionId: "a".repeat(32),
    schemaVersion: 5,
    turnId: "b".repeat(32),
    view: "pack_panel",
  };
  const v5Batch = { ...v5, view: "agent_batch" };
  const decision = (id: string, context: Row) => ({
    decision_context_json: context,
    id: pseudonymize("review_action", id),
  });
  const employment = [{ employerKey: "c".repeat(32) }];
  const exportedPick = {
    catalogVersion: 1,
    code: "too_senior",
    itemId: null,
    kind: "standard",
    versionId: null,
  };
  return {
    "audit/protected_attributes.jsonl": [
      { kind: "rule", rule: { alias: "protected-1" } },
      { evidence: { provider: "exa" }, kind: "evidence" },
      { evidence: { provider: null }, kind: "evidence" },
      {
        kind: "query_plan",
        query_plan: { numResults: [25], variantCount: 1 },
      },
      { kind: "protected_wording", source: "prompt_text", text: "under 28" },
      { kind: "protected_wording", source: "notes.assumptions.0", text: "x" },
    ],
    "calibration/samples.jsonl": [{ id: "x" }],
    "tables/decisions.jsonl": [
      decision(uuid(0x11), v2),
      decision(uuid(0x12), v2),
      decision(uuid(0x21), v3),
      decision(uuid(0x22), v5),
      decision(uuid(0x23), v5Batch),
    ],
    "tables/evaluations.jsonl": [
      { checklist_evidence_json: { schemaVersion: 6 } },
      { checklist_evidence_json: { schemaVersion: 7 } },
    ],
    "tables/feedback.jsonl": [
      {
        structured_feedback_json: { schemaVersion: 1, sourceKind: "standard" },
      },
      { structured_feedback_json: { reasons: [exportedPick, exportedPick] } },
    ],
    "tables/profiles.jsonl": [
      {
        profile_json: { currentEmployment: [{ employerKey: "5001" }] },
        provider: "crust",
      },
      { profile_json: { currentEmployment: employment }, provider: "exa" },
    ],
    "tables/results.jsonl": [
      { code_checklist_evidence_json: { schemaVersion: 6 } },
      { code_checklist_evidence_json: { schemaVersion: 7 } },
    ],
    "tables/runs.jsonl": [{ source: "crust_search" }, { source: "exa_search" }],
  };
}

function withBundle(bundle: Bundle, operation: (root: string) => void): void {
  const root = mkdtempSync(path.join(tmpdir(), "provena-training-check-"));
  try {
    for (const [file, rows] of Object.entries(bundle)) {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      writeFileSync(
        path.join(root, file),
        rows.map((row) => `${JSON.stringify(row)}\n`).join(""),
      );
    }
    operation(root);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
}

function assertFails(bundle: Bundle, counts: Row, expected: RegExp): void {
  withBundle(bundle, (root) => {
    assert.throws(
      () =>
        assertSeededBundle(root, seed as never, counts as never, pseudonymize),
      expected,
    );
  });
}

test("takes exactly the disposable-local confirmation and no connection option", () => {
  assert.equal(
    parseTrainingExportCheckArguments(["--confirm-disposable-local"]),
    true,
  );
  assert.equal(
    parseTrainingExportCheckArguments(["--", "--confirm-disposable-local"]),
    true,
  );
  for (const arguments_ of [
    [],
    ["--database-url=postgresql://elsewhere/postgres"],
    ["--confirm-disposable-local", "--database-url=postgresql://x"],
    ["--confirm-disposable-local", "--confirm-disposable-local"],
    ["confirm"],
  ]) {
    assert.equal(parseTrainingExportCheckArguments(arguments_), false);
  }
});

test("prints usage and connects nowhere without the confirmation", async () => {
  const errors: string[] = [];
  let connected = false;
  const code = await runTrainingExportCheckCli(
    [],
    {
      connect: async () => {
        connected = true;
        throw new Error("never");
      },
      now: () => new Date(),
      stdout: () => undefined,
    },
    (message) => errors.push(message),
  );
  assert.equal(code, 2);
  assert.deepEqual(errors, [trainingExportCheckUsage]);
  assert.equal(connected, false);
});

test("reports one content-free line when the database is not the local stack", async () => {
  const errors: string[] = [];
  const client = {
    end: async () => undefined,
    query: async () => ({
      rows: [{ database: "production" }],
    }),
  } as unknown as Client;
  const code = await runTrainingExportCheckCli(
    ["--confirm-disposable-local"],
    {
      connect: async () => client,
      now: () => new Date(),
      stdout: () => undefined,
    },
    (message) => errors.push(message),
  );
  assert.equal(code, 1);
  assert.deepEqual(errors, [trainingExportCheckFailure]);
});

test("refuses a session that is not the pinned local database", async () => {
  const fake = (database: string) =>
    ({
      query: async () => ({ rows: [{ database }] }),
    }) as unknown as Pick<Client, "query">;
  await assertDisposableLocalDatabase(fake("postgres"));
  await assert.rejects(
    assertDisposableLocalDatabase(fake("production")),
    /refuses a non-local database/u,
  );
  for (const url of [
    "postgresql://postgres:secret@db.example.supabase.co:5432/postgres",
    "postgresql://postgres:postgres@127.0.0.1:5432/postgres",
    "postgresql://postgres:postgres@localhost:54322/postgres",
    "postgresql://postgres:postgres@127.0.0.1:54322/other",
  ]) {
    await assert.rejects(
      assertDisposableLocalDatabase(fake("postgres"), url),
      /refuses a non-local database/u,
    );
  }
});

test("accepts a bundle that shows both eras and nothing from the denied Company", () => {
  withBundle(validBundle(), (root) => {
    const counts = assertSeededBundle(
      root,
      seed as never,
      rowCounts as never,
      pseudonymize,
    );
    assert.deepEqual(counts.files, {
      "tables/decisions.jsonl": 5,
      "tables/profiles.jsonl": 2,
    });
  });
});

test("accepts a version 4 context that kept only the version 3 keys", () => {
  const bundle = validBundle();
  const row = bundle["tables/decisions.jsonl"]?.[0];
  if (row !== undefined) {
    row.decision_context_json = {
      promptVersionId: "a".repeat(32),
      schemaVersion: 4,
      turnId: "b".repeat(32),
      view: "chat",
    };
  }
  withBundle(bundle, (root) => {
    assert.doesNotThrow(() =>
      assertSeededBundle(root, seed as never, rowCounts as never, pseudonymize),
    );
  });
});

test("fails on every way the export can lose an era, a context or the consent rule", () => {
  const cases: [string, (bundle: Bundle) => void, Row | undefined, RegExp][] = [
    [
      "a projection mismatch",
      () => undefined,
      { ...rowCounts, projectionVersionMismatch: 1 },
      /projectionVersionMismatch/u,
    ],
    [
      "an incomplete root",
      () => undefined,
      { ...rowCounts, rootIncompleteDecisions: 1 },
      /rootIncompleteDecisions/u,
    ],
    [
      "a missing allowed decision",
      (bundle) => bundle["tables/decisions.jsonl"]?.pop(),
      undefined,
      /missing from the export/u,
    ],
    [
      "an exported denied decision",
      (bundle) =>
        bundle["tables/decisions.jsonl"]?.push({
          decision_context_json: { schemaVersion: 3 },
          id: pseudonymize("review_action", uuid(0x31)),
        }),
      undefined,
      /denied Company was exported/u,
    ],
    [
      "a null decision context",
      (bundle) => {
        const row = bundle["tables/decisions.jsonl"]?.[0];
        if (row !== undefined) row.decision_context_json = null;
      },
      undefined,
      /no decision context/u,
    ],
    [
      "no version 3 context",
      (bundle) => {
        for (const row of bundle["tables/decisions.jsonl"] ?? []) {
          row.decision_context_json = { schemaVersion: 2 };
        }
      },
      undefined,
      /versions 2, 3 and 5/u,
    ],
    [
      "no version 5 context",
      (bundle) => {
        for (const index of [3, 4]) {
          const row = bundle["tables/decisions.jsonl"]?.[index];
          if (row !== undefined) {
            row.decision_context_json = {
              promptVersionId: "a".repeat(32),
              schemaVersion: 3,
              turnId: "b".repeat(32),
              view: "chat",
            };
          }
        }
      },
      undefined,
      /versions 2, 3 and 5/u,
    ],
    [
      "no agent batch context",
      (bundle) => {
        const row = bundle["tables/decisions.jsonl"]?.[4];
        if (row !== undefined) {
          row.decision_context_json = {
            promptVersionId: "a".repeat(32),
            schemaVersion: 5,
            turnId: "b".repeat(32),
            view: "pack_panel",
          };
        }
      },
      undefined,
      /no agent batch decision context/u,
    ],
    [
      "an unpseudonymised version 5 turn",
      (bundle) => {
        const row = bundle["tables/decisions.jsonl"]?.[3];
        if (row !== undefined) {
          row.decision_context_json = {
            promptVersionId: "a".repeat(32),
            schemaVersion: 5,
            turnId: uuid(1),
            view: "pack_panel",
          };
        }
      },
      undefined,
      /unpseudonymised id/u,
    ],
    [
      "a version 5 context that kept its conversation",
      (bundle) => {
        const row = bundle["tables/decisions.jsonl"]?.[3];
        if (row !== undefined) {
          row.decision_context_json = {
            conversationId: "c".repeat(32),
            promptVersionId: "a".repeat(32),
            schemaVersion: 5,
            turnId: "b".repeat(32),
            view: "pack_panel",
          };
        }
      },
      undefined,
      /version 5 context lost its view or carries/u,
    ],
    [
      "a version 5 context that kept its tool call, source or proposal",
      (bundle) => {
        const row = bundle["tables/decisions.jsonl"]?.[3];
        if (row !== undefined) {
          row.decision_context_json = {
            promptVersionId: "a".repeat(32),
            schemaVersion: 5,
            source: "member",
            turnId: "b".repeat(32),
            view: "pack_panel",
          };
        }
      },
      undefined,
      /version 5 context lost its view or carries/u,
    ],
    [
      "a version 5 context that lost its view",
      (bundle) => {
        const row = bundle["tables/decisions.jsonl"]?.[3];
        if (row !== undefined) {
          row.decision_context_json = {
            promptVersionId: "a".repeat(32),
            schemaVersion: 5,
            turnId: "b".repeat(32),
            view: "chat",
          };
        }
      },
      undefined,
      /version 5 context lost its view or carries/u,
    ],
    [
      "an unpseudonymised turn",
      (bundle) => {
        const row = bundle["tables/decisions.jsonl"]?.[2];
        if (row !== undefined) {
          row.decision_context_json = {
            promptVersionId: "a".repeat(32),
            schemaVersion: 3,
            turnId: uuid(1),
          };
        }
      },
      undefined,
      /unpseudonymised id/u,
    ],
    [
      "an unpseudonymised version 4 turn",
      (bundle) => {
        const row = bundle["tables/decisions.jsonl"]?.[0];
        if (row !== undefined) {
          row.decision_context_json = {
            promptVersionId: "a".repeat(32),
            schemaVersion: 4,
            turnId: uuid(1),
            view: "chat",
          };
        }
      },
      undefined,
      /unpseudonymised id/u,
    ],
    [
      "a version 4 context that kept its source",
      (bundle) => {
        const row = bundle["tables/decisions.jsonl"]?.[0];
        if (row !== undefined) {
          row.decision_context_json = {
            promptVersionId: "a".repeat(32),
            schemaVersion: 4,
            source: "member",
            turnId: "b".repeat(32),
            view: "chat",
          };
        }
      },
      undefined,
      /its source or its proposal/u,
    ],
    [
      "a version 4 context that kept its proposal",
      (bundle) => {
        const row = bundle["tables/decisions.jsonl"]?.[0];
        if (row !== undefined) {
          row.decision_context_json = {
            promptVersionId: "a".repeat(32),
            proposedActionId: "c".repeat(32),
            schemaVersion: 4,
            turnId: "b".repeat(32),
            view: "chat",
          };
        }
      },
      undefined,
      /its source or its proposal/u,
    ],
    [
      "a profile without a provider",
      (bundle) => {
        const row = bundle["tables/profiles.jsonl"]?.[0];
        if (row !== undefined) delete row.provider;
      },
      undefined,
      /no provider/u,
    ],
    [
      "an Exa profile without an employer key",
      (bundle) => {
        const row = bundle["tables/profiles.jsonl"]?.[1];
        if (row !== undefined) row.profile_json = { currentEmployment: [] };
      },
      undefined,
      /employer key/u,
    ],
    [
      "no v7 evidence",
      (bundle) => {
        bundle["tables/results.jsonl"] = [
          { code_checklist_evidence_json: { schemaVersion: 6 } },
        ];
      },
      undefined,
      /evidence versions 6 and 7/u,
    ],
    [
      "one source only",
      (bundle) => {
        bundle["tables/runs.jsonl"] = [{ source: "crust_search" }];
      },
      undefined,
      /both sources/u,
    ],
    [
      "no audit evidence provider",
      (bundle) => {
        bundle["audit/protected_attributes.jsonl"] = (
          bundle["audit/protected_attributes.jsonl"] ?? []
        ).filter((row) => row.kind !== "evidence");
      },
      undefined,
      /provider for both eras/u,
    ],
    [
      "no query plan in audit",
      (bundle) => {
        bundle["audit/protected_attributes.jsonl"] = (
          bundle["audit/protected_attributes.jsonl"] ?? []
        ).filter((row) => row.kind !== "query_plan");
      },
      undefined,
      /no query plan structure/u,
    ],
    [
      "no routed prompt text",
      (bundle) => {
        bundle["audit/protected_attributes.jsonl"] = (
          bundle["audit/protected_attributes.jsonl"] ?? []
        ).filter((row) => row.kind !== "protected_wording");
      },
      undefined,
      /routed prompt text or notes/u,
    ],
    [
      "prompt wording in a feature file",
      (bundle) => {
        bundle["tables/strategy_versions.jsonl"] = [
          { prompt_text: "Senior engineers under 28, female" },
        ];
      },
      undefined,
      /outside the audit partition/u,
    ],
    [
      "query text in a feature file",
      (bundle) => {
        bundle["tables/runs.jsonl"] = [
          {
            source: "crust_search",
            q: "senior engineers who worked at Acme on payments",
          },
          { source: "exa_search" },
        ];
      },
      undefined,
      /outside the audit partition/u,
    ],
    [
      "a raw employer key",
      (bundle) => {
        const row = bundle["tables/profiles.jsonl"]?.[1];
        if (row !== undefined) {
          row.profile_json = {
            currentEmployment: [{ employerKey: "exa:123456789" }],
          };
        }
      },
      undefined,
      /employer key/u,
    ],
    [
      "no rejection that cites several reasons",
      (bundle) => {
        bundle["tables/feedback.jsonl"] = [
          { structured_feedback_json: { reasons: [] } },
        ];
      },
      undefined,
      /several reasons/u,
    ],
    [
      "an exported reason that carries its text",
      (bundle) => {
        bundle["tables/feedback.jsonl"] = [
          {
            structured_feedback_json: {
              reasons: [
                { code: "too_senior", kind: "standard", text: "Too senior" },
                { code: "too_junior", kind: "standard", text: "Too junior" },
              ],
            },
          },
        ];
      },
      undefined,
      /more than its kind/u,
    ],
    [
      "no calibration sample",
      (bundle) => {
        bundle["calibration/samples.jsonl"] = [];
      },
      undefined,
      /calibration sample/u,
    ],
  ];
  for (const [label, mutate, counts, expected] of cases) {
    const bundle = validBundle();
    mutate(bundle);
    assertFails(bundle, counts ?? rowCounts, expected);
    assert.ok(label.length > 0);
  }
});

const report = [
  "Coverage by run source (sourcing_runs.source)",
  "",
  "Source crust_search",
  "  decisions: 2 (approvals 1)",
  "  hidden samples retained: 5",
  "",
  "Source exa_search",
  "  decisions: 3 (approvals 2)",
  "  hidden samples retained: 6",
  "",
  "Root completeness: 0 terminal decisions without a whole chain.",
].join("\n");

test("reads hidden samples per source from the coverage report and requires both", () => {
  assert.deepEqual(
    [...hiddenSamplesBySource(report)],
    [
      ["crust_search", 5],
      ["exa_search", 6],
    ],
  );
  assert.doesNotThrow(() => assertCoverageReport(report));
  assert.throws(
    () => assertCoverageReport(report.replace("retained: 6", "retained: 0")),
    /no hidden sample/u,
  );
  assert.throws(
    () =>
      assertCoverageReport(
        report.replace("Source exa_search", "Source other_source"),
      ),
    /no hidden sample/u,
  );
  assert.throws(
    () =>
      assertCoverageReport(
        report.replace("Root completeness: 0", "Root completeness: 2"),
      ),
    /incomplete decision root/u,
  );
});
