import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";

/** IDs-only readback for the exact run used by the browser scoring journey. */
export async function readSourcingScoringFootprint(runId: string) {
  const owner = new Client({
    application_name: "provena_e2e_sourcing_scoring_footprint",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  try {
    await owner.connect();
    const run = await owner.query<{ jobRunId: string; status: string }>(
      `select job_run_id as "jobRunId", status
       from app.sourcing_runs where id = $1::uuid`,
      [runId],
    );
    if (run.rows.length !== 1) throw new Error("Exact sourcing run missing");
    const rows = await owner.query<{
      eligibility: string;
      evaluationId: string | null;
      profileSnapshotId: string;
      resultId: string;
    }>(
      `select result_row.id as "resultId",
         result_row.eligibility,
         result_row.profile_snapshot_id as "profileSnapshotId",
         evaluation_row.id as "evaluationId"
       from app.sourcing_run_results as result_row
       left join app.candidate_evaluations as evaluation_row
         on evaluation_row.sourcing_run_result_id = result_row.id
       where result_row.sourcing_run_id = $1::uuid
       order by result_row.provider_rank asc, result_row.id asc`,
      [runId],
    );
    const jobs = await owner.query<{
      attemptNumber: number;
      id: string;
      status: string;
    }>(
      `select id, status, attempt_number as "attemptNumber"
       from app.job_runs
       where job_type = 'evaluate-sourcing-run-v1'
         and subject_type = 'sourcing_run'
         and subject_id = $1::uuid
       order by attempt_number asc, created_at asc, id asc`,
      [runId],
    );
    const searchOutbox = await owner.query<{ id: string }>(
      `select id from app.outbox_events
       where event_type = 'provena/sourcing-run.requested.v1'
         and payload_json->>'recordId' = $1::text
       order by id asc`,
      [run.rows[0]!.jobRunId],
    );
    const evaluationOutbox = await owner.query<{
      id: string;
      recordId: string;
    }>(
      `select id, payload_json->>'recordId' as "recordId"
       from app.outbox_events
       where event_type = 'provena/sourcing-run.evaluation.requested.v1'
         and aggregate_id = $1::uuid
       order by created_at asc, id asc`,
      [runId],
    );
    return Object.freeze({
      evaluationJobs: jobs.rows,
      evaluationOutbox: evaluationOutbox.rows,
      rows: rows.rows,
      runStatus: run.rows[0]!.status,
      searchJobId: run.rows[0]!.jobRunId,
      searchOutboxIds: searchOutbox.rows.map((row) => row.id),
    });
  } finally {
    await owner.end().catch(() => undefined);
  }
}
