import { Client, type QueryResultRow } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";
import {
  prepareLocalSupabaseSession,
  type ActiveLocalSupabaseRuntime,
} from "../database/local-supabase-session.js";
import { verifyLocalSupabaseTopology } from "../database/local-supabase-topology.js";
import {
  createLocalPromptLifecycleSavepointRepository,
  reviewedLocalStrategyPrompts,
  runPromptLifecycleTransaction,
  type PromptLifecycleResult,
  type ReviewedPromptExpectation,
} from "./ai-prompts.js";

const capability = "local_prompt_lifecycle_verification";
const priorPromptId = "fa100000-0000-4000-8000-000000000001";
const targetPromptId = "fa100000-0000-4000-8000-000000000002";
const promptIds = Object.freeze([priorPromptId, targetPromptId]);
const schemaJson = '{"type":"object"}';
const schemaHash =
  "ff419ebbeba438f66900abe77818ce940702bdfe70fa173cb94beecee8d3f112";
const expectation: ReviewedPromptExpectation = Object.freeze({
  capability,
  id: targetPromptId,
  model: "synthetic-model",
  provider: "openai",
  schemaHash,
  templateHash:
    "01bc0b9934e311b0390af816553f20558e367ece50582a49811a1bfa24181ffe",
  version: 2,
});
const failureMessage = "Local AI prompt lifecycle verification failed.";
const successMessage = "Local AI prompt lifecycle verification passed.";

function failAt(stage: string): false {
  console.error(`${failureMessage} Stage: ${stage}.`);
  return false;
}

interface LifecycleRow extends QueryResultRow {
  readonly active: boolean;
  readonly id: string;
  readonly retired: boolean;
}

function isLifecycleRow(value: unknown): value is LifecycleRow {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.active === "boolean" &&
    typeof row.id === "string" &&
    typeof row.retired === "boolean"
  );
}

async function loadLifecycle(
  client: Client,
  ids: readonly string[],
): Promise<readonly LifecycleRow[] | null> {
  const result = await client.query<LifecycleRow>(
    `select id::text,activated_at is not null as active,
       retired_at is not null as retired
     from app.ai_prompt_versions where id=any($1::uuid[]) order by id`,
    [ids],
  );
  return result.rows.every(isLifecycleRow) ? result.rows : null;
}

function matchesLifecycle(
  actual: readonly LifecycleRow[] | null,
  expected: readonly LifecycleRow[],
): boolean {
  return (
    actual !== null &&
    actual.length === expected.length &&
    expected.every((row, index) => {
      const found = actual[index];
      return (
        found?.active === row.active &&
        found.id === row.id &&
        found.retired === row.retired
      );
    })
  );
}

async function seedSyntheticPrompts(client: Client): Promise<boolean> {
  const result = await client.query(
    `insert into app.ai_prompt_versions (
         id,capability,version_number,provider,model_default,prompt_template,
         output_schema_json,schema_hash,activated_at
       ) values
         ($1::uuid,$2,1,'openai','synthetic-model','synthetic-prior-template-v1',
          $3::jsonb,$4,pg_catalog.transaction_timestamp()),
         ($5::uuid,$2,2,'openai','synthetic-model','synthetic-reviewed-template-v2',
          $3::jsonb,$4,null)`,
    [priorPromptId, capability, schemaJson, schemaHash, targetPromptId],
  );
  return result.rowCount === 2;
}

async function stillOwnsLocalTarget(
  runtime: ActiveLocalSupabaseRuntime,
): Promise<boolean> {
  const topology = await verifyLocalSupabaseTopology(runtime);
  return "state" in topology && topology.state === "ready";
}

function matchesResult(
  result: PromptLifecycleResult,
  action: "activate" | "already_active",
  retiredIds: readonly string[],
): boolean {
  if (!("state" in result) || result.state !== "activated") return false;
  const plan = result.plans[0];
  return (
    result.plans.length === 1 &&
    plan?.action === action &&
    plan.capability === capability &&
    plan.promptId === targetPromptId &&
    plan.retirePromptIds.length === retiredIds.length &&
    retiredIds.every((id, index) => plan.retirePromptIds[index] === id)
  );
}

async function exerciseLifecycle(
  client: Client,
  runtime: ActiveLocalSupabaseRuntime,
): Promise<boolean> {
  const reviewedIds = reviewedLocalStrategyPrompts.map((prompt) => prompt.id);
  const reviewedBefore = await loadLifecycle(client, reviewedIds);
  const syntheticBefore = await loadLifecycle(client, promptIds);
  if (
    reviewedBefore === null ||
    reviewedBefore.length !== reviewedIds.length ||
    reviewedBefore.some((row) => row.active || row.retired) ||
    syntheticBefore === null ||
    syntheticBefore.length !== 0
  ) {
    return failAt("reviewed_prompt_preflight");
  }
  if (!(await seedSyntheticPrompts(client))) {
    return failAt("synthetic_seed");
  }
  const activate = await runPromptLifecycleTransaction(
    "activate",
    [expectation],
    () => stillOwnsLocalTarget(runtime),
    () => createLocalPromptLifecycleSavepointRepository(client),
  );
  if (!matchesResult(activate, "activate", [priorPromptId])) {
    return failAt(
      `synthetic_activation_${"failure" in activate ? activate.failure : "result"}`,
    );
  }
  if (
    !matchesLifecycle(await loadLifecycle(client, promptIds), [
      { active: true, id: priorPromptId, retired: true },
      { active: true, id: targetPromptId, retired: false },
    ])
  ) {
    return failAt("synthetic_activation_state");
  }
  const replay = await runPromptLifecycleTransaction(
    "activate",
    [expectation],
    () => stillOwnsLocalTarget(runtime),
    () => createLocalPromptLifecycleSavepointRepository(client),
  );
  if (!matchesResult(replay, "already_active", [])) {
    return failAt(
      `synthetic_replay_${"failure" in replay ? replay.failure : "result"}`,
    );
  }
  return matchesLifecycle(
    await loadLifecycle(client, reviewedIds),
    reviewedBefore,
  )
    ? true
    : failAt("reviewed_prompt_postflight");
}

async function verifyAiPromptLifecycle(): Promise<boolean> {
  const prepared = prepareLocalSupabaseSession();
  if (!("session" in prepared)) return failAt("local_session");
  let client: Client | null = null;
  let connected = false;
  let exercised = false;
  let closed = false;
  let rolledBack = false;
  let transactionOpen = false;
  let databaseClean = false;
  try {
    if (await stillOwnsLocalTarget(prepared.session.runtime)) {
      client = new Client({
        application_name: "provena_local_ai_prompt_lifecycle_verification",
        connectionString: resolveLocalDatabaseConnectionUrl(),
        connectionTimeoutMillis: 10_000,
        query_timeout: 30_000,
      });
      await client.connect();
      connected = true;
      await client.query("begin isolation level serializable");
      transactionOpen = true;
      await client.query("set local role provena_migrator");
      exercised = await exerciseLifecycle(client, prepared.session.runtime);
    } else {
      failAt("local_topology");
    }
  } catch {
    failAt("unexpected_error");
    exercised = false;
  } finally {
    if (client !== null) {
      if (transactionOpen) {
        try {
          await client.query("rollback");
          rolledBack = true;
        } catch {
          failAt("outer_rollback");
        }
      }
      if (connected && rolledBack) {
        try {
          const synthetic = await loadLifecycle(client, promptIds);
          const reviewed = await loadLifecycle(
            client,
            reviewedLocalStrategyPrompts.map((prompt) => prompt.id),
          );
          databaseClean =
            synthetic?.length === 0 &&
            reviewed?.length === reviewedLocalStrategyPrompts.length &&
            reviewed.every((row) => !row.active && !row.retired);
        } catch {
          failAt("post_rollback_check");
        }
      }
      try {
        await client.end();
        closed = true;
      } catch {
        failAt("database_close");
      }
    }
  }
  const disposed = prepared.session.dispose();
  if (!disposed) return failAt("local_session_cleanup");
  if (!rolledBack || !databaseClean) return failAt("rollback_cleanup");
  if (!closed) return failAt("database_close");
  return exercised;
}

void verifyAiPromptLifecycle().then(
  (verified) => {
    if (verified) {
      console.log(successMessage);
    } else {
      process.exitCode = 1;
    }
  },
  () => {
    console.error(failureMessage);
    process.exitCode = 1;
  },
);
