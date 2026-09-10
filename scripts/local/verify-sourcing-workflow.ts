import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";

import { sourcingRunExecuteRequestedEnvelopeSchema } from "@provena/contracts";
import { createDatabase } from "@provena/database";
import { Client } from "pg";

import {
  createSourcingTestHarness,
  sourcingPrivateSentinel,
  type SourcingContinuation,
} from "../../apps/workflows/testkit/sourcing-harness.js";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";
import {
  prepareLocalSupabaseRuntime,
  systemLocalSupabaseRuntimeDependencies,
} from "../database/supabase-runtime.js";
import { verifyLocalSupabaseTopology } from "../database/local-supabase-topology.js";
import { localWorkerDatabaseUrl } from "./environment.js";

const failureMessage = "Synthetic A5 durable workflow acceptance failed.";
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

type Counts = Readonly<{
  attempts: number;
  evaluated: number;
  qualified: number;
  receipts: number;
  returned: number;
  status: string;
  surfaced: number;
}>;

async function counts(owner: Client, runId: string): Promise<Counts> {
  const result = await owner.query<Counts>(
    `select run_row.status::text as status,run_row.qualified_count as qualified,
       (select count(*)::integer from app.sourcing_search_receipts receipt where receipt.sourcing_run_id=run_row.id) as receipts,
       (select coalesce(sum(receipt.returned_count),0)::integer from app.sourcing_search_receipts receipt where receipt.sourcing_run_id=run_row.id) as returned,
       (select count(*)::integer from app.sourcing_evaluation_work_items work where work.sourcing_run_id=run_row.id) as surfaced,
       (select count(*)::integer from app.sourcing_evaluation_work_items work where work.sourcing_run_id=run_row.id and work.accepted_evaluation_id is not null) as evaluated,
       (select count(*)::integer from app.sourcing_evaluation_attempts attempt join app.sourcing_evaluation_work_items work on work.id=attempt.work_item_id where work.sourcing_run_id=run_row.id) as attempts
     from app.sourcing_runs run_row where run_row.id=$1::uuid`,
    [runId],
  );
  assert(result.rows[0]);
  return result.rows[0];
}

/** Only generated work is executed; no receipt, result or evaluation is seeded. */
export async function verifySourcingWorkflowRun(
  input: Readonly<{
    runId: string;
    roleId: string;
    phase: "search" | SourcingContinuation;
  }>,
) {
  assert(uuid.test(input.runId) && uuid.test(input.roleId));
  // The authenticated browser worker holds the lifecycle lock throughout this
  // child. Inspect the exact local topology independently without reacquiring
  // its lock or invoking any lifecycle command.
  const prepared = prepareLocalSupabaseRuntime(
    systemLocalSupabaseRuntimeDependencies,
  );
  if (!("runtime" in prepared))
    throw new Error(`${failureMessage} (local-runtime)`);
  const topology = await verifyLocalSupabaseTopology(prepared.runtime);
  if (!("state" in topology) || topology.state !== "ready") {
    prepared.runtime.dispose();
    throw new Error(`${failureMessage} (local-topology)`);
  }
  const owner = new Client({
    connectionString: resolveLocalDatabaseConnectionUrl(),
    application_name: "provena_a5_durable_acceptance",
  });
  let database = createDatabase(localWorkerDatabaseUrl, { runtime: "worker" });
  let stage = "scope";
  try {
    await owner.connect();
    await owner.query("set role provena_migrator");
    const scope = await owner.query<{ status: string }>(
      `select run_row.status::text as status from app.sourcing_runs run_row
       join app.roles role_row on role_row.id=run_row.role_id
       where run_row.id=$1::uuid and run_row.role_id=$2::uuid
         and role_row.title like 'Synthetic A5 Acceptance %'
         and run_row.requested_batch_size=300 and run_row.source='crust_search'`,
      [input.runId, input.roleId],
    );
    assert.deepEqual(scope.rows, [
      { status: input.phase === "search" ? "queued" : "completed" },
    ]);
    if (input.phase !== "search") {
      stage = input.phase;
      const continuation = createSourcingTestHarness(database, {
        identityPrefix: input.runId,
      });
      await continuation.dispatch();
      if (input.phase === "recover") {
        // Observe the actual stored deadline. Do not backdate work or shorten
        // production policy to manufacture a recovery proof.
        const due = await owner.query<{ wait: number }>(
          `select coalesce(max(greatest(0, ceil(extract(epoch from
             (work.recovery_at-clock_timestamp()))*1000))),0)::integer as wait
           from app.sourcing_evaluation_work_items work
           where work.role_id=$1::uuid and work.status in ('pending','awaiting_prompt')`,
          [input.roleId],
        );
        const wait = due.rows[0]?.wait;
        assert(
          wait !== undefined && wait >= 0 && wait <= 120_000,
          "Recovery must use the bounded stored production deadline.",
        );
        if (wait > 0)
          await new Promise((resolve) => setTimeout(resolve, wait + 50));
      }
      await continuation.continue(input.phase, input.roleId);
      const importRuns = await owner.query<{ id: string }>(
        "select id::text from app.sourcing_runs where role_id=$1::uuid and source<>'crust_search' order by run_number",
        [input.roleId],
      );
      for (const run of importRuns.rows) {
        for (const event of continuation.childEvents(run.id)) {
          const evaluated = await continuation.evaluate(event);
          assert(
            evaluated !== null &&
              typeof evaluated === "object" &&
              "outcome" in evaluated &&
              evaluated.outcome === "accepted",
            "An imported candidate must retain an accepted evaluation.",
          );
        }
      }
      continuation.assertPublicBoundaries();
      return Object.freeze({
        kind: "completed" as const,
        runId: input.runId,
        phase: input.phase,
        fakeImportLookupCalls: continuation.importLookupCalls,
        selectedImportAcknowledgmentsLost:
          continuation.selectedImportAcknowledgmentsLost,
        fakeProposalCalls: continuation.proposalCalls,
        fakeScoringCalls: continuation.scoringCallCount,
      });
    }
    const beforeDispatch = await counts(owner, input.runId);
    assert.deepEqual(beforeDispatch, {
      attempts: 0,
      evaluated: 0,
      qualified: 0,
      receipts: 0,
      returned: 0,
      status: "queued",
      surfaced: 0,
    });
    let harness = createSourcingTestHarness(database, {
      identityPrefix: input.runId,
    });
    stage = "dispatch";
    assert.equal(harness.searchCallCount, 0);
    await harness.dispatch();
    const initialEvents = harness.runEvents(input.runId);
    assert.equal(initialEvents.length, 1);
    const envelope = sourcingRunExecuteRequestedEnvelopeSchema.parse(
      initialEvents[0],
    );
    harness.injectLostAcknowledgments();
    stage = "search-commit-acknowledgment";
    await harness.executeParent(envelope, true);
    stage = "receipt-replay-and-surfacing";
    await harness.executeParent(envelope);
    assert.equal(harness.searchCallCount, 1);
    const initialChildren = harness.childEvents(input.runId);
    assert.equal(initialChildren.length, 300);
    assert.deepEqual(harness.faultCounts, {
      searchSettlementAcknowledgmentsLost: 1,
      childAcknowledgmentsLost: 1,
    });
    assert.deepEqual(await counts(owner, input.runId), {
      attempts: 0,
      evaluated: 0,
      qualified: 0,
      receipts: 1,
      returned: 300,
      status: "evaluating",
      surfaced: 300,
    });
    stage = "evaluate-first-200";
    for (const event of initialChildren.slice(0, 200))
      await harness.evaluate(event);
    const checkpoint = await counts(owner, input.runId);
    assert.equal(checkpoint.evaluated, 200);
    assert.equal(checkpoint.attempts, 200);
    assert.equal(harness.scoringCallCount, 200);
    const committed = await owner.query<{ id: string; evaluation: string }>(
      `select id::text,accepted_evaluation_id::text as evaluation
       from app.sourcing_evaluation_work_items where sourcing_run_id=$1::uuid
         and accepted_evaluation_id is not null order by id`,
      [input.runId],
    );
    const workflow = await owner.query<{ runId: string }>(
      `select job.inngest_run_id as "runId" from app.sourcing_run_jobs detail
       join app.job_runs job on job.id=detail.job_run_id where detail.sourcing_run_id=$1::uuid`,
      [input.runId],
    );
    assert(workflow.rows[0]?.runId);
    harness.assertPublicBoundaries();
    // Discard the connection, engine and all SDK checkpoints. Only PostgreSQL
    // and the original IDs-only delivery envelopes survive this interruption.
    await database.close();
    database = createDatabase(localWorkerDatabaseUrl, { runtime: "worker" });
    harness = createSourcingTestHarness(database, {
      identityPrefix: input.runId,
      workflowRunId: workflow.rows[0].runId,
    });
    stage = "restart-parent";
    await harness.executeParent(envelope);
    assert.equal(harness.searchCallCount, 0);
    stage = "replay-all-300-children";
    for (const event of initialChildren) await harness.evaluate(event);
    assert.equal(harness.scoringCallCount, 100);
    assert(
      [...harness.scoredInputCounts.values()].every((count) => count === 1),
    );
    const retained = await owner.query<{ id: string; evaluation: string }>(
      `select id::text,accepted_evaluation_id::text as evaluation
       from app.sourcing_evaluation_work_items where id=any($1::uuid[]) order by id`,
      [committed.rows.map((row) => row.id)],
    );
    assert.deepEqual(retained.rows, committed.rows);
    const completed = await counts(owner, input.runId);
    assert.deepEqual(completed, {
      attempts: 300,
      evaluated: 300,
      qualified: 19,
      receipts: 1,
      returned: 300,
      status: "completed",
      surfaced: 300,
    });
    stage = "serialized-boundaries";
    const boundaryRows = await owner.query<{ value: unknown }>(
      `select event.payload_json as value from app.outbox_events event
       where event.aggregate_id=$1::uuid or event.payload_json->>'roleId'=$2::text
       union all select pg_catalog.jsonb_build_object('before',audit.before_json,'after',audit.after_json) from app.audit_events audit
       where audit.resource_id=$1::uuid or audit.resource_id=$2::uuid`,
      [input.runId, input.roleId],
    );
    assert(
      !JSON.stringify(boundaryRows.rows).includes(sourcingPrivateSentinel),
    );
    harness.assertPublicBoundaries();
    return Object.freeze({
      kind: "completed" as const,
      runId: input.runId,
      checkpointEvaluations: checkpoint.evaluated,
      committedEvaluationsRetained: retained.rows.length,
      fakeSearchCalls: 1,
      fakeScoringCalls: 300,
      resumedFakeSearchCalls: harness.searchCallCount,
      resumedFakeScoringCalls: harness.scoringCallCount,
      ...completed,
    });
  } catch {
    throw new Error(`${failureMessage} (${stage})`);
  } finally {
    await database.close().catch(() => undefined);
    await owner.end().catch(() => undefined);
    prepared.runtime.dispose();
  }
}

function isRequest(value: unknown): value is {
  runId: string;
  roleId: string;
  phase: "search" | SourcingContinuation;
} {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return false;
  const request = value as Record<string, unknown>;
  return (
    Object.keys(request).sort().join(",") === "phase,roleId,runId" &&
    typeof request.phase === "string" &&
    [
      "search",
      "imports",
      "recover",
      "expansion",
      "feedback_no_change",
      "feedback_changed",
    ].includes(request.phase) &&
    typeof request.runId === "string" &&
    uuid.test(request.runId) &&
    typeof request.roleId === "string" &&
    uuid.test(request.roleId)
  );
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  process.once("message", (message: unknown) => {
    if (!isRequest(message)) {
      process.exitCode = 2;
      process.disconnect?.();
      return;
    }
    void verifySourcingWorkflowRun(message).then(
      (result) => process.send?.(result, () => process.disconnect?.()),
      (error: unknown) => {
        const safe =
          error instanceof Error && error.message.startsWith(failureMessage)
            ? error.message
            : failureMessage;
        process.send?.({ kind: "failed", message: safe }, () =>
          process.disconnect?.(),
        );
        process.exitCode = 1;
      },
    );
  });
}
