import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

import type { Client } from "pg";

import {
  parseTrainingDatasetColumnClassification,
  readDatasetColumnInventory,
  readTrainingDatasetColumnClassification,
  trainingDatasetNeverWrittenColumns,
  trainingDatasetReadForScrubColumns,
  verifyTrainingDatasetColumnClassification,
  type DatasetReaderPolicy,
  type DatasetRelationInventoryRow,
  type TrainingDatasetColumnClassification,
} from "./classification.js";

const incomplete =
  /^Error: The training dataset column classification is incomplete[.]$/u;
const wider =
  /^Error: The training dataset reader can read beyond its column classification[.]$/u;
const invalid = /^Error: Invalid training dataset column classification[.]$/u;

const classification = readTrainingDatasetColumnClassification();

function readerPolicy(
  table: string,
  qual: string,
  overrides: Partial<DatasetReaderPolicy> = {},
): DatasetReaderPolicy {
  return {
    command: "r",
    name: `${table.slice("app.".length)}_dataset_reader_select`,
    permissive: true,
    qual,
    reader_only: true,
    ...overrides,
  };
}

function unclassifiedRow(
  name: string,
  overrides: Partial<DatasetRelationInventoryRow> = {},
): DatasetRelationInventoryRow {
  return {
    granted_columns: [],
    name,
    reader_policies: [],
    relkind: "r",
    row_security: true,
    table_select: false,
    ...overrides,
  };
}

/** The catalog a correctly migrated database reports for `classification`. */
function matchingInventory(
  source: TrainingDatasetColumnClassification = classification,
): DatasetRelationInventoryRow[] {
  return [
    ...source.tables.map((table) => ({
      granted_columns: table.columns.map(({ name }) => name),
      name: table.name,
      reader_policies: [readerPolicy(table.name, table.rowFilter)],
      relkind: "r",
      row_security: true,
      table_select: false,
    })),
    unclassifiedRow("app.members"),
    unclassifiedRow("app.people"),
    unclassifiedRow("private.candidate_review_reason_catalogue"),
  ].sort((left, right) =>
    left.name < right.name ? -1 : left.name > right.name ? 1 : 0,
  );
}

function withRow(
  name: string,
  change: (row: DatasetRelationInventoryRow) => DatasetRelationInventoryRow,
): DatasetRelationInventoryRow[] {
  const inventory = matchingInventory();
  const index = inventory.findIndex((row) => row.name === name);
  assert.notEqual(index, -1);
  inventory[index] = change(inventory[index]!);
  return inventory;
}

function verify(inventory: readonly DatasetRelationInventoryRow[]): void {
  verifyTrainingDatasetColumnClassification(classification, inventory);
}

type ClassificationFile = Record<string, unknown> & {
  tables: (Record<string, unknown> & {
    columns: Record<string, unknown>[];
    name: string;
  })[];
};

function checkedFile(): ClassificationFile {
  return JSON.parse(
    readFileSync(
      fileURLToPath(
        new URL(
          "../../infrastructure/training-dataset/column-classification.json",
          import.meta.url,
        ),
      ),
      "utf8",
    ),
  ) as ClassificationFile;
}

function mutatedFile(change: (file: ClassificationFile) => void): unknown {
  const file = checkedFile();
  change(file);
  return file;
}

function table(
  file: ClassificationFile,
  name: string,
): ClassificationFile["tables"][number] {
  const found = file.tables.find((entry) => entry.name === name);
  assert.ok(found);
  return found;
}

function column(
  file: ClassificationFile,
  tableName: string,
  columnName: string,
): Record<string, unknown> {
  const found = table(file, tableName).columns.find(
    (entry) => entry.name === columnName,
  );
  assert.ok(found);
  return found;
}

function qualified(disposition: string): string[] {
  return classification.tables.flatMap((entry) =>
    entry.columns
      .filter((candidate) => candidate.disposition === disposition)
      .map(({ name }) => `${entry.name}.${name}`),
  );
}

test("loads the checked training dataset column classification", () => {
  assert.equal(classification.formatVersion, 1);
  assert.equal(classification.tables.length, 28);
  assert.equal(
    classification.tables.reduce((sum, entry) => sum + entry.columns.length, 0),
    289,
  );
  assert.deepEqual(
    Object.fromEntries(
      classification.tables
        .filter(({ rowFilter }) => rowFilter !== "true")
        .map(({ name, rowFilter }) => [name, rowFilter]),
    ),
    {
      "app.ai_prompt_versions":
        "(capability = 'sourcing_profile_judgement'::text)",
      "app.ai_run_sources":
        "(EXISTS ( SELECT 1\n   FROM app.ai_runs judge_run\n  WHERE ((judge_run.id = ai_run_sources.ai_run_id) AND (judge_run.capability = 'sourcing_profile_judgement'::text))))",
      "app.ai_runs": "(capability = 'sourcing_profile_judgement'::text)",
      "app.review_actions":
        "(action = ANY (ARRAY['approve'::app.review_action, 'reject'::app.review_action]))",
    },
  );
  assert.deepEqual(
    classification.tables
      .filter(({ output }) => output === null)
      .map(({ name }) => name),
    ["app.training_dataset_releases"],
  );
});

test("records the legal decisions on names, titles and free text", () => {
  // Q5: candidate names and the client Company stay out of every release but
  // are read so the scrub can remove them; the Role title is kept as written.
  assert.deepEqual(trainingDatasetReadForScrubColumns(classification), [
    "app.companies.name",
    "app.companies.primary_domain",
    "app.person_profile_snapshots.first_name",
    "app.person_profile_snapshots.full_name",
    "app.person_profile_snapshots.last_name",
  ]);
  assert.deepEqual(column(checkedFile(), "app.roles", "title"), {
    disposition: "include",
    name: "title",
  });
  assert.deepEqual(qualified("gate"), [
    "app.candidate_evaluations.ranking_reason",
    "app.criterion_evaluations.explanation",
    "app.criterion_verdict_corrections.note",
    "app.feedback_events.reason_text",
    "app.sourcing_sample_labels.note",
    "app.strategy_criteria.criterion_key",
    "app.strategy_criteria.description",
    "app.strategy_criteria.label",
    "app.strategy_versions.prompt_text",
  ]);
  // Q4: the protected-attribute evidence and rules reach only the audit
  // partition.
  assert.deepEqual(qualified("audit-only"), [
    "app.candidate_evaluations.checklist_evidence_json",
    "app.sourcing_run_results.code_checklist_evidence_json",
    "app.strategy_versions.filters_json",
  ]);
  const releaseColumns = classification.tables
    .find(({ name }) => name === "app.training_dataset_releases")
    ?.columns.map(({ name }) => `app.training_dataset_releases.${name}`);
  assert.equal(releaseColumns?.length, 16);
  assert.deepEqual(trainingDatasetNeverWrittenColumns(classification), [
    "app.companies.name",
    "app.companies.primary_domain",
    "app.person_profile_snapshots.first_name",
    "app.person_profile_snapshots.full_name",
    "app.person_profile_snapshots.last_name",
    "app.review_actions.recorded_at",
    ...(releaseColumns ?? []),
  ]);
});

test("pseudonymises every identifier under a named entity scope", () => {
  const scopes = new Set<string>();
  for (const entry of classification.tables) {
    for (const candidate of entry.columns) {
      if (candidate.disposition === "pseudonymize") scopes.add(candidate.scope);
      if (
        entry.output !== null &&
        (candidate.name === "id" || candidate.name.endsWith("_id"))
      ) {
        assert.equal(
          candidate.disposition,
          "pseudonymize",
          `${entry.name}.${candidate.name}`,
        );
      }
    }
  }
  assert.deepEqual([...scopes].sort(), [
    "ai_run",
    "brain",
    "brain_version",
    "bulk_operation",
    "candidacy",
    "client_decision",
    "client_decision_correction",
    "company",
    "criterion",
    "criterion_correction",
    "criterion_evaluation",
    "evaluation",
    "feedback",
    "label",
    "member",
    "message",
    "person",
    "prompt_version",
    "reply_label_event",
    "result",
    "review_action",
    "role",
    "run",
    "sample",
    "snapshot",
    "state_event",
    "strategy",
    "strategy_version",
    "submission",
  ]);
});

test("agrees with the exact column set and row filters the pgTAP suite pins", () => {
  const suite = readFileSync(
    fileURLToPath(
      new URL(
        "../../supabase/tests/201_training_dataset_reader.test.sql",
        import.meta.url,
      ),
    ),
    "utf8",
  );
  const columnLiteral =
    /'(\{[^']*\})'::jsonb,\s*'the dataset reader can read exactly the classified columns'/u.exec(
      suite,
    );
  assert.ok(columnLiteral?.[1]);
  assert.deepEqual(
    JSON.parse(columnLiteral[1]) as unknown,
    Object.fromEntries(
      classification.tables.map((entry) => [
        entry.name.slice("app.".length),
        entry.columns.map(({ name }) => name),
      ]),
    ),
  );

  const filterArguments =
    /jsonb_build_object\(\s*((?:'[a-z_]+', E?'(?:[^']|'')*',?\s*)+)\),\s*'exactly four dataset reader policies filter rows/u.exec(
      suite,
    );
  assert.ok(filterArguments?.[1]);
  const filters = Object.fromEntries(
    [...filterArguments[1].matchAll(/'([a-z_]+)', (E?)'((?:[^']|'')*)'/gu)].map(
      ([, name, escape, literal]) => {
        const unquoted = literal!.replaceAll("''", "'");
        return [
          `app.${name!}`,
          escape === "E" ? unquoted.replaceAll("\\n", "\n") : unquoted,
        ];
      },
    ),
  );
  assert.deepEqual(
    filters,
    Object.fromEntries(
      classification.tables
        .filter(({ rowFilter }) => rowFilter !== "true")
        .map(({ name, rowFilter }) => [name, rowFilter]),
    ),
  );
});

test("accepts a catalog that grants exactly the classified columns", () => {
  const verified = verifyTrainingDatasetColumnClassification(
    classification,
    matchingInventory(),
  );
  assert.equal(verified.tables, classification.tables);
  assert.deepEqual(
    verified.readForScrubColumns,
    trainingDatasetReadForScrubColumns(classification),
  );
  assert.deepEqual(
    verified.neverWrittenColumns,
    trainingDatasetNeverWrittenColumns(classification),
  );
});

test("fails when a granted column is not classified", () => {
  assert.throws(
    () =>
      verify(
        withRow("app.person_profile_snapshots", (row) => ({
          ...row,
          granted_columns: [...row.granted_columns, "photo_url"],
        })),
      ),
    incomplete,
  );
  assert.throws(
    () =>
      verify(
        withRow("app.people", (row) => ({ ...row, granted_columns: ["id"] })),
      ),
    incomplete,
  );
  assert.throws(
    () =>
      verify(
        withRow("private.candidate_review_reason_catalogue", (row) => ({
          ...row,
          granted_columns: ["code"],
        })),
      ),
    incomplete,
  );
});

test("fails when a classified column or table is not granted", () => {
  assert.throws(
    () =>
      verify(
        withRow("app.review_actions", (row) => ({
          ...row,
          granted_columns: row.granted_columns.filter(
            (name) => name !== "recorded_at",
          ),
        })),
      ),
    incomplete,
  );
  assert.throws(
    () =>
      verify(matchingInventory().filter(({ name }) => name !== "app.roles")),
    incomplete,
  );
  const duplicated = matchingInventory();
  duplicated.push(duplicated[0]!);
  assert.throws(() => verify(duplicated), incomplete);
});

test("fails when the reader holds a table-level SELECT", () => {
  assert.throws(
    () =>
      verify(
        withRow("app.review_actions", (row) => ({
          ...row,
          table_select: true,
        })),
      ),
    wider,
  );
  assert.throws(
    () =>
      verify(withRow("app.people", (row) => ({ ...row, table_select: true }))),
    wider,
  );
});

test("fails when a classified table's policy is missing or differs", () => {
  const cases: readonly ((
    row: DatasetRelationInventoryRow,
  ) => DatasetRelationInventoryRow)[] = [
    (row) => ({ ...row, reader_policies: [] }),
    (row) => ({
      ...row,
      reader_policies: [readerPolicy(row.name, "true")],
    }),
    (row) => ({
      ...row,
      reader_policies: [
        readerPolicy(row.name, "(action <> 'skip'::app.review_action)"),
      ],
    }),
    (row) => ({
      ...row,
      reader_policies: [
        readerPolicy(row.name, row.reader_policies[0]!.qual!, {
          name: "dataset_reader_select",
        }),
      ],
    }),
    (row) => ({
      ...row,
      reader_policies: [
        readerPolicy(row.name, row.reader_policies[0]!.qual!, {
          permissive: false,
        }),
      ],
    }),
    (row) => ({
      ...row,
      reader_policies: [
        readerPolicy(row.name, row.reader_policies[0]!.qual!, {
          command: "*",
        }),
      ],
    }),
    (row) => ({
      ...row,
      reader_policies: [
        readerPolicy(row.name, row.reader_policies[0]!.qual!, {
          reader_only: false,
        }),
      ],
    }),
    (row) => ({
      ...row,
      reader_policies: [
        ...row.reader_policies,
        readerPolicy(row.name, "true", { name: "public_select" }),
      ],
    }),
    (row) => ({ ...row, row_security: false }),
    (row) => ({ ...row, relkind: "v" }),
  ];
  for (const change of cases) {
    assert.throws(() => verify(withRow("app.review_actions", change)), wider);
  }
  assert.throws(
    () =>
      verify(
        withRow("app.companies", (row) => ({
          ...row,
          reader_policies: [
            readerPolicy(row.name, "(status = 'active'::text)"),
          ],
        })),
      ),
    wider,
  );
});

test("fails when an unclassified table carries a policy for the reader", () => {
  assert.throws(
    () =>
      verify(
        withRow("app.people", (row) => ({
          ...row,
          reader_policies: [readerPolicy(row.name, "true")],
        })),
      ),
    wider,
  );
});

test("rejects a malformed classification", () => {
  const rejected: readonly unknown[] = [
    null,
    mutatedFile((file) => {
      file.formatVersion = 2;
    }),
    mutatedFile((file) => {
      delete (file.dispositions as Record<string, unknown>).gate;
    }),
    mutatedFile((file) => {
      (file.dispositions as Record<string, unknown>).exclude = "Not granted.";
    }),
    mutatedFile((file) => {
      file.tables.reverse();
    }),
    mutatedFile((file) => {
      file.tables.push(file.tables[0]!);
    }),
    mutatedFile((file) => {
      table(file, "app.roles").name = "roles";
    }),
    mutatedFile((file) => {
      table(file, "app.roles").columns.reverse();
    }),
    mutatedFile((file) => {
      const columns = table(file, "app.roles").columns;
      columns.splice(1, 0, structuredClone(columns[0]!));
    }),
    mutatedFile((file) => {
      table(file, "app.roles").columns = [];
    }),
    mutatedFile((file) => {
      column(file, "app.roles", "title").disposition = "exclude";
    }),
    mutatedFile((file) => {
      column(file, "app.roles", "status").precision = "day";
    }),
    mutatedFile((file) => {
      delete column(file, "app.roles", "created_at").precision;
    }),
    mutatedFile((file) => {
      column(file, "app.roles", "created_at").precision = "year";
    }),
    mutatedFile((file) => {
      column(file, "app.roles", "status").scope = "role";
    }),
    mutatedFile((file) => {
      delete column(file, "app.roles", "id").scope;
    }),
    mutatedFile((file) => {
      column(file, "app.roles", "id").scope = "Role";
    }),
    mutatedFile((file) => {
      column(file, "app.roles", "title").note = "Kept as written.";
    }),
    mutatedFile((file) => {
      table(file, "app.roles").rowFilter = "true";
    }),
    mutatedFile((file) => {
      table(file, "app.roles").rowFilter = " (status = 'active'::text)";
    }),
    mutatedFile((file) => {
      table(file, "app.roles").output = "roles.csv";
    }),
    mutatedFile((file) => {
      table(file, "app.roles").output = null;
    }),
    mutatedFile((file) => {
      table(file, "app.training_dataset_releases").output =
        "tables/releases.jsonl";
    }),
    mutatedFile((file) => {
      delete table(file, "app.roles").output;
    }),
  ];
  for (const value of rejected) {
    assert.throws(
      () => parseTrainingDatasetColumnClassification(value),
      invalid,
    );
  }
});

test("reads the reader's grants and policies from the catalog", async () => {
  const queries: string[] = [];
  const rows = matchingInventory();
  const inventory = await readDatasetColumnInventory({
    query: (async (text: string) => {
      queries.push(text);
      return { rows };
    }) as unknown as Client["query"],
  });

  assert.equal(inventory, rows);
  assert.equal(queries.length, 1);
  for (const fragment of [
    "pg_catalog.has_column_privilege(",
    "pg_catalog.has_table_privilege(",
    "'provena_dataset_reader'",
    "pg_catalog.pg_get_expr(policy.polqual, policy.polrelid)",
    "0::oid = any(policy.polroles)",
    "namespace.nspname in ('app', 'private')",
    "not attribute.attisdropped",
  ]) {
    assert.ok(queries[0]!.includes(fragment), fragment);
  }
});
