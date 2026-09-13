import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { strategyPromptTemplateMaximumCodePoints } from "../../packages/application/src/strategy-prompt-template.js";
import { MAX_SCHEMA_REVISION } from "../../packages/database/src/schema-compatibility.js";
import type { ActiveLocalSupabaseRuntime } from "../database/local-supabase-session.js";
import { localSupabaseIdentity } from "../database/supabase-identity.js";
import {
  manageReviewedLocalPrompts,
  planReviewedPromptLifecycle,
  reviewedCompanyCohortRouteStrategyPrompts,
  reviewedCoverageStrategyPrompts,
  reviewedLocalStrategyPrompts,
  reviewedProfileStatedStrategyPrompts,
  reviewedPromptTemplatesLoad,
  reviewedRankedRouteStrategyPrompts,
  reviewedRouteStrategyPrompts,
  reviewedSearchResolvableStrategyPrompts,
  runPromptLifecycleTransaction,
  selectReviewedLocalPrompts,
  type LocalPromptLifecycleDependencies,
  type PromptLifecycleRepository,
  type ReviewedPromptExpectation,
} from "./ai-prompts.js";

const expected = reviewedLocalStrategyPrompts[0]!;

test("local activation pins the checked Filters V3, route-aware, ranked-route, company-first, coverage and profile-stated prompt definitions", async () => {
  const migrations = await Promise.all(
    [
      "20260911160100_seed_strategy_filters_v3_prompts.sql",
      "20260912120300_seed_strategy_route_prompts.sql",
      "20260912140200_seed_strategy_ranked_route_prompts.sql",
      "20260912170200_seed_strategy_company_cohort_prompts.sql",
      "20260912180000_seed_strategy_search_resolvable_prompts.sql",
      "20260913150200_seed_strategy_generation_v14_prompts.sql",
      "20260913180200_seed_strategy_generation_v15_prompts.sql",
    ].map((file) =>
      readFile(
        new URL(`../../supabase/migrations/${file}`, import.meta.url),
        "utf8",
      ),
    ),
  );
  // Each Strategy row carries its own reviewed schema hash; the expansion and
  // feedback-review rows are activated through their own lifecycle.
  const definitions = migrations
    .flatMap((migration) =>
      Array.from(
        migration.matchAll(
          /prompt_id constant uuid := '([^']+)';(?:\s*previous_id constant uuid := '[^']+';\s*previous_prompt_hash constant text :=\s*'[a-f0-9]+';)?\s*expected_prompt_hash constant text :=\s*'([a-f0-9]+)';\s*expected_schema_hash constant text :=\s*'([a-f0-9]+)';/gu,
        ),
      ),
    )
    .filter((definition) => definition[1]!.startsWith("a4000000-"));
  assert.equal(definitions.length, 14);
  const reviewed = [
    ...reviewedLocalStrategyPrompts,
    ...reviewedRouteStrategyPrompts,
    ...reviewedRankedRouteStrategyPrompts,
    ...reviewedCompanyCohortRouteStrategyPrompts,
    ...reviewedSearchResolvableStrategyPrompts,
    ...reviewedCoverageStrategyPrompts,
    ...reviewedProfileStatedStrategyPrompts,
  ];
  assert.deepEqual(
    reviewed.map((prompt) => [
      prompt.id,
      prompt.templateHash,
      prompt.schemaHash,
    ]),
    definitions.map((definition) => definition.slice(1)),
  );
  assert.deepEqual(
    reviewed.map((prompt) => prompt.version),
    [9, 5, 10, 6, 11, 7, 12, 8, 13, 9, 14, 10, 15, 11],
  );
  // The default set (staging activation and bare preview) must stay one
  // prompt per capability; route-aware, ranked-route, company-first, coverage
  // and profile-stated prompts are selected by id.
  for (const set of [
    reviewedLocalStrategyPrompts,
    reviewedRouteStrategyPrompts,
    reviewedRankedRouteStrategyPrompts,
    reviewedCompanyCohortRouteStrategyPrompts,
    reviewedSearchResolvableStrategyPrompts,
    reviewedCoverageStrategyPrompts,
    reviewedProfileStatedStrategyPrompts,
  ])
    assert.equal(
      new Set(set.map((prompt) => prompt.capability)).size,
      set.length,
    );
  assert.deepEqual(
    selectReviewedLocalPrompts([
      "activate",
      "a4000000-0000-4000-8000-000000000011",
      "a4000000-0000-4000-8000-000000000012",
      "--confirm-reviewed-local",
    ])?.expectations.map((prompt) => prompt.version),
    [10, 6],
  );
  assert.deepEqual(
    selectReviewedLocalPrompts([
      "activate",
      "a4000000-0000-4000-8000-000000000013",
      "a4000000-0000-4000-8000-000000000014",
      "--confirm-reviewed-local",
    ])?.expectations.map((prompt) => prompt.version),
    [11, 7],
  );
  assert.deepEqual(
    selectReviewedLocalPrompts([
      "activate",
      "a4000000-0000-4000-8000-000000000015",
      "a4000000-0000-4000-8000-000000000016",
      "--confirm-reviewed-local",
    ])?.expectations.map((prompt) => prompt.version),
    [12, 8],
  );
});
const runtime: ActiveLocalSupabaseRuntime = {
  desktop: false,
  docker: {
    createNetwork: () => true,
    inspectNetwork: () => ({ state: "absent" }),
    inspectProjectContainers: () => ({ state: "absent" }),
    // Reading prompts touches no lifecycle, so a call here is a defect rather
    // than a case to stub: throwing makes it fail loudly instead of quietly.
    removeNetwork: (): never => {
      throw new Error("this command must not remove the Docker network");
    },
    removeProjectContainers: () => true,
  },
  identity: localSupabaseIdentity,
  runSupabase: () => ({ signal: null, status: 0, stdout: "" }),
};

function state(
  result: Awaited<ReturnType<typeof runPromptLifecycleTransaction>>,
) {
  assert("state" in result);
  return result.state;
}

function promptRow(
  prompt: ReviewedPromptExpectation,
  lifecycle: "active" | "inactive" | "retired",
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    capability: prompt.capability,
    id: prompt.id,
    lifecycle,
    model: prompt.model,
    provider: prompt.provider,
    schemaHash: prompt.schemaHash,
    schemaJsonHash: prompt.schemaHash,
    template: "Use only the supplied Brain facts.",
    templateHash: prompt.templateHash,
    version: prompt.version,
    ...overrides,
  };
}

class FakeRepository implements PromptLifecycleRepository {
  readonly calls: string[] = [];
  activateResult = true;
  closeFailure = false;
  retireResult = true;
  revision: unknown = MAX_SCHEMA_REVISION;
  rows: readonly unknown[] = [promptRow(expected, "inactive")];

  async begin(readOnly: boolean): Promise<void> {
    this.calls.push(`begin:${String(readOnly)}`);
  }
  async readSchemaRevision(): Promise<unknown> {
    this.calls.push("revision");
    return this.revision;
  }
  async loadPrompts(
    _capabilities: readonly string[],
    lockRows: boolean,
  ): Promise<readonly unknown[]> {
    this.calls.push(`load:${String(lockRows)}`);
    return this.rows;
  }
  async retire(ids: readonly string[]): Promise<boolean> {
    this.calls.push(`retire:${ids.join(",")}`);
    return this.retireResult;
  }
  async activate(ids: readonly string[]): Promise<boolean> {
    this.calls.push(`activate:${ids.join(",")}`);
    return this.activateResult;
  }
  async commit(): Promise<void> {
    this.calls.push("commit");
  }
  async rollback(): Promise<void> {
    this.calls.push("rollback");
  }
  async close(): Promise<void> {
    this.calls.push("close");
    if (this.closeFailure) throw new Error("synthetic close failure");
  }
}

test("selects only reviewed prompt IDs and requires explicit activation confirmation", () => {
  const firstId = reviewedLocalStrategyPrompts[0]?.id ?? "";
  assert.equal(
    selectReviewedLocalPrompts(["--", "preview"])?.expectations.length,
    2,
  );
  assert.deepEqual(
    selectReviewedLocalPrompts(["preview", firstId])?.expectations.map(
      (prompt) => prompt.id,
    ),
    [firstId],
  );
  assert.equal(
    selectReviewedLocalPrompts([
      "activate",
      firstId,
      "--confirm-reviewed-local",
    ])?.mode,
    "activate",
  );
  for (const invalid of [
    [],
    ["activate", firstId],
    ["activate", "unknown", "--confirm-reviewed-local"],
    ["preview", firstId, firstId],
    ["preview", "--confirm-reviewed-local"],
  ]) {
    assert.equal(selectReviewedLocalPrompts(invalid), null);
  }
});

test("plans exact activation, replacement, and idempotent active state", () => {
  const priorId = "b4000000-0000-4000-8000-000000000001";
  assert.deepEqual(
    planReviewedPromptLifecycle(
      [
        promptRow(expected, "inactive"),
        promptRow(expected, "active", { id: priorId }),
      ],
      [expected],
    ),
    [
      {
        action: "activate",
        capability: expected.capability,
        promptId: expected.id,
        retirePromptIds: [priorId],
      },
    ],
  );
  const active = promptRow(expected, "active");
  const replayPlan = planReviewedPromptLifecycle([active], [expected])?.[0];
  assert.equal(replayPlan?.action, "already_active");
  assert.deepEqual(replayPlan?.retirePromptIds, []);
});

test("rejects retired, changed, missing, and conflicting prompt state", () => {
  for (const rows of [
    [],
    [promptRow(expected, "retired")],
    [promptRow(expected, "inactive", { templateHash: "changed" })],
    [
      promptRow(expected, "inactive"),
      promptRow(expected, "active", {
        id: "b4000000-0000-4000-8000-000000000001",
      }),
      promptRow(expected, "active", {
        id: "b4000000-0000-4000-8000-000000000002",
      }),
    ],
  ]) {
    assert.equal(planReviewedPromptLifecycle(rows, [expected]), null);
  }
});

test("previews read-only and activates replacements atomically", async () => {
  const preview = new FakeRepository();
  assert.equal(
    state(
      await runPromptLifecycleTransaction(
        "preview",
        [expected],
        async () => true,
        () => preview,
      ),
    ),
    "previewed",
  );
  assert.deepEqual(preview.calls, [
    "begin:true",
    "revision",
    "load:false",
    "commit",
    "close",
  ]);

  const activation = new FakeRepository();
  const priorId = "b4000000-0000-4000-8000-000000000001";
  activation.rows = [
    promptRow(expected, "inactive"),
    promptRow(expected, "active", { id: priorId }),
  ];
  assert.equal(
    state(
      await runPromptLifecycleTransaction(
        "activate",
        [expected],
        async () => true,
        () => activation,
      ),
    ),
    "activated",
  );
  assert.deepEqual(activation.calls.slice(3, 6), [
    `retire:${priorId}`,
    `activate:${expected.id}`,
    "commit",
  ]);
});

test("rolls back schema, prompt, update, and ownership failures", async () => {
  for (const arrange of [
    (repository: FakeRepository) => (repository.revision = "wrong"),
    (repository: FakeRepository) => (repository.rows = []),
    (repository: FakeRepository) => (repository.activateResult = false),
  ]) {
    const repository = new FakeRepository();
    arrange(repository);
    assert(
      "failure" in
        (await runPromptLifecycleTransaction(
          "activate",
          [expected],
          async () => true,
          () => repository,
        )),
    );
    assert(repository.calls.includes("rollback"));
    assert.equal(repository.calls.includes("commit"), false);
  }
  const lost = new FakeRepository();
  const result = await runPromptLifecycleTransaction(
    "activate",
    [expected],
    async () => false,
    () => lost,
  );
  assert.deepEqual(result, { failure: "local_ownership_lost" });
  assert(lost.calls.includes("rollback"));
});

test("refuses a reviewed prompt whose template the worker input loader cannot load", async () => {
  const bounded = "r".repeat(strategyPromptTemplateMaximumCodePoints);
  const oversized = `${bounded}r`;
  assert.equal(
    reviewedPromptTemplatesLoad([promptRow(expected, "inactive")], [expected]),
    true,
  );
  assert.equal(
    reviewedPromptTemplatesLoad(
      [promptRow(expected, "inactive", { template: bounded })],
      [expected],
    ),
    true,
  );
  for (const template of [oversized, " Leading whitespace.", ""]) {
    assert.equal(
      reviewedPromptTemplatesLoad(
        [promptRow(expected, "inactive", { template })],
        [expected],
      ),
      false,
    );
  }
  for (const mode of ["preview", "activate"] as const) {
    const repository = new FakeRepository();
    repository.rows = [
      promptRow(expected, "inactive", { template: oversized }),
    ];
    assert.deepEqual(
      await runPromptLifecycleTransaction(
        mode,
        [expected],
        async () => true,
        () => repository,
      ),
      { failure: "prompt_template_unloadable" },
    );
    assert.equal(
      repository.calls.some((call) => call.startsWith("activate:")),
      false,
    );
    assert(repository.calls.includes("rollback"));
    assert.equal(repository.calls.includes("commit"), false);
  }
});

test("the seeded-row pgTAP guard checks the worker template bound", async () => {
  const guard = await readFile(
    new URL(
      "../../supabase/tests/101_strategy_prompt_template_bound.test.sql",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(
    guard,
    new RegExp(
      `char_length\\(prompt_template\\) > ${strategyPromptTemplateMaximumCodePoints}\\b`,
      "u",
    ),
  );
});

test("holds verified local ownership through commit and cleanup", async () => {
  const repository = new FakeRepository();
  let topologyChecks = 0;
  let disposed = 0;
  const dependencies: LocalPromptLifecycleDependencies = {
    createRepository: () => repository,
    prepareSession: () => ({
      session: {
        dispose: () => {
          disposed += 1;
          return true;
        },
        runtime,
      },
    }),
    verifyTopology: async () => {
      topologyChecks += 1;
      return { state: "ready" };
    },
  };
  const result = await manageReviewedLocalPrompts(
    "preview",
    [expected],
    dependencies,
  );
  assert("state" in result);
  assert.equal(result.state, "previewed");
  assert.equal(topologyChecks, 2);
  assert.equal(disposed, 1);
});
