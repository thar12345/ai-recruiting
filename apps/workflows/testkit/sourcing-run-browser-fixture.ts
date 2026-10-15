import { randomUUID } from "node:crypto";

import type { SourcingProfileJudgePort } from "@provena/application";
import { createDatabase } from "@provena/database";
import {
  FakeSourcingProfileJudge,
  FakeSourcingRunSearch,
  RecordingEventPublisher,
} from "@provena/testkit";
import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import { localWorkerDatabaseUrl } from "../../../scripts/local/environment.js";
import { createEvaluateSourcingRun } from "../src/inngest/evaluate-sourcing-run.js";
import { createExecuteSourcingRun } from "../src/inngest/execute-sourcing-run.js";
import { createOutboxDispatcher } from "../src/inngest/outbox-dispatcher.js";

type RunRequest = Readonly<{
  judgement:
    "failed" | "succeeded" | "partial_then_success" | "partial_exhausted";
  kind: "run";
  resultCount: number;
  roleId: string;
  runId: string;
}>;

type JudgeVerdict = "met" | "not" | "not_enough_evidence" | "partly";
const judgeVerdicts: readonly string[] = [
  "met",
  "not",
  "not_enough_evidence",
  "partly",
];

type RepairRequest = Readonly<{
  evaluationJobId: string;
  /** S6 (PRO-305): which fake-judge scenario settles the evaluation job;
   * defaults to "succeeded". */
  judgement: "failed" | "succeeded";
  kind: "repair";
  roleId: string;
  runId: string;
  /** S6 (PRO-305): per-batch-ref verdicts (`p1`..`p25`) the fake judge
   * returns for every criterion, replacing its default (`p1` "not", every
   * other ref "met"). */
  verdicts: Readonly<Record<string, JudgeVerdict>> | null;
}>;

type FixtureRequest = RunRequest | RepairRequest;

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

function parseFixtureRequest(value: unknown): FixtureRequest | null {
  if (!record(value)) return null;
  if (value.kind === "repair") {
    if (
      Object.keys(value).sort().join(",") !==
        "evaluationJobId,judgement,kind,roleId,runId,verdicts" ||
      typeof value.evaluationJobId !== "string" ||
      !uuid.test(value.evaluationJobId) ||
      (value.judgement !== "failed" && value.judgement !== "succeeded") ||
      typeof value.roleId !== "string" ||
      !uuid.test(value.roleId) ||
      typeof value.runId !== "string" ||
      !uuid.test(value.runId)
    )
      return null;
    let verdicts: Record<string, JudgeVerdict> | null = null;
    if (value.verdicts !== null) {
      if (!record(value.verdicts)) return null;
      verdicts = {};
      for (const [ref, verdict] of Object.entries(value.verdicts)) {
        if (
          !/^p(?:[1-9]|1[0-9]|2[0-5])$/u.test(ref) ||
          typeof verdict !== "string" ||
          !judgeVerdicts.includes(verdict)
        ) {
          return null;
        }
        verdicts[ref] = verdict as JudgeVerdict;
      }
    }
    return Object.freeze({
      evaluationJobId: value.evaluationJobId,
      judgement: value.judgement,
      kind: "repair",
      roleId: value.roleId,
      runId: value.runId,
      verdicts,
    });
  }
  if (
    Object.keys(value).sort().join(",") !==
    "judgement,kind,resultCount,roleId,runId"
  ) {
    return null;
  }
  if (
    value.kind !== "run" ||
    typeof value.judgement !== "string" ||
    ![
      "failed",
      "succeeded",
      "partial_then_success",
      "partial_exhausted",
    ].includes(String(value.judgement)) ||
    typeof value.roleId !== "string" ||
    !uuid.test(value.roleId) ||
    typeof value.runId !== "string" ||
    !uuid.test(value.runId) ||
    typeof value.resultCount !== "number" ||
    !Number.isSafeInteger(value.resultCount) ||
    value.resultCount < 1 ||
    value.resultCount > 100
  ) {
    return null;
  }
  return Object.freeze({
    judgement: value.judgement as RunRequest["judgement"],
    kind: "run",
    resultCount: value.resultCount,
    roleId: value.roleId,
    runId: value.runId,
  });
}

function syntheticProviderRows(
  count: number,
  runId: string,
): readonly unknown[] {
  const runIdentity = runId.replaceAll("-", "");
  return Array.from({ length: count }, (_, index) => {
    const ordinal = index + 1;
    return Object.freeze({
      basic_profile: Object.freeze({
        current_title: ordinal === 1 ? "Principal Engineer" : "Engineer",
        headline: `Synthetic worker profile ${ordinal}`,
        location: ordinal === 1 ? "Toronto, Canada" : null,
        name: `Worker Candidate ${String(ordinal).padStart(3, "0")}`,
        // A real Search response nests the photo under `basic_profile`
        // (observed 2026-10-05), so the browser lane reaches the review card
        // through the normalizer's real read path.
        profile_picture_permalink:
          ordinal === 1
            ? "https://images.example.test/worker-candidate-001.jpg"
            : null,
      }),
      contact: Object.freeze({
        personal_emails: Object.freeze([
          Object.freeze({
            email: `must-not-persist-${ordinal}@example.invalid`,
          }),
        ]),
      }),
      crustdata_person_id: `approval-flow-${runIdentity}-${ordinal}`,
      education: Object.freeze({
        schools:
          ordinal === 1
            ? Object.freeze([
                Object.freeze({
                  degree: "Master of Applied Science",
                  description: "Synthetic robotics research lab",
                  end_year: 2020,
                  location: Object.freeze({ raw: "Toronto, Ontario, Canada" }),
                  school: "Synthetic University",
                  start_year: 2016,
                }),
              ])
            : Object.freeze([]),
      }),
      experience: Object.freeze({
        employment_details: Object.freeze({
          current: Object.freeze([
            Object.freeze({
              crustdata_company_id: 7_000_000 + ordinal,
              end_date: null,
              name: ordinal % 2 === 0 ? "Notion" : "Synthetic Company",
              start_date: "2023-03-01T00:00:00",
              title: ordinal === 1 ? "Principal Engineer" : "Engineer",
            }),
          ]),
          past: Object.freeze([
            Object.freeze({
              crustdata_company_id: 8_000_000 + ordinal,
              end_date: "2023-02-01T00:00:00",
              name: "Previous Synthetic Company",
              start_date: "2020-01-01T00:00:00",
              title: "Engineer II",
            }),
          ]),
        }),
      }),
      social_handles: Object.freeze({
        professional_network_identifier: Object.freeze({
          profile_url: `https://www.linkedin.com/in/approval-flow-${runIdentity}-${ordinal}`,
        }),
      }),
    });
  });
}

function functionId(value: object): unknown {
  return Reflect.get(Reflect.get(value, "opts"), "id");
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fixtureJudge(
  scenario: RunRequest["judgement"],
  verdicts: RepairRequest["verdicts"] = null,
): Readonly<{
  port: SourcingProfileJudgePort;
  requestSizes: number[];
}> {
  const fake = new FakeSourcingProfileJudge(
    scenario === "failed"
      ? Object.freeze({
          errorCode: "provider_refused" as const,
          kind: "failure" as const,
          retryable: false,
        })
      : "succeeded",
    verdicts === null
      ? undefined
      : (ref) => verdicts[ref] ?? (ref === "p1" ? "not" : "met"),
  );
  const requestSizes: number[] = [];
  const port: SourcingProfileJudgePort = {
    judge: async (request) => {
      requestSizes.push(request.rows.length);
      const response = await fake.judge(request);
      if (
        response.outcome !== "succeeded" ||
        (scenario !== "partial_then_success" &&
          scenario !== "partial_exhausted") ||
        (scenario === "partial_then_success" && requestSizes.length > 1)
      ) {
        return response;
      }
      if (
        !record(response.output) ||
        !Array.isArray(response.output.profiles)
      ) {
        throw new Error("Synthetic judge output shape changed");
      }
      // The last profile is missing from an otherwise valid model response.
      // A retry must carry only that unresolved result, and the exhausted
      // scenario proves the durable three-attempt boundary.
      return Object.freeze({
        ...response,
        output: Object.freeze({
          profiles: response.output.profiles.slice(0, -1),
        }),
      });
    },
  };
  return Object.freeze({ port, requestSizes });
}

async function dispatch(
  worker: ReturnType<typeof createDatabase>,
  jobId: string,
  eventName: string,
  networkAttempts: { value: number },
): Promise<Readonly<{ dispatcherId: string; envelope: unknown }>> {
  const publisher = new RecordingEventPublisher();
  const client = new Inngest({
    id: "approval-flow-worker-fixture",
    isDev: true,
    fetch: async () => {
      networkAttempts.value += 1;
      throw new Error("provider_network_forbidden");
    },
  });
  const dispatcher = createOutboxDispatcher(client, worker, {
    claimToken: randomUUID,
    now: () => new Date(),
    publisher,
  });
  const dispatcherId = functionId(dispatcher);
  if (dispatcherId !== "dispatch-outbox-v1") {
    throw new Error("Unexpected dispatcher registration");
  }
  const exactPublications = () =>
    publisher.published.filter(
      (event) =>
        event.eventName === eventName &&
        record(event.envelope) &&
        event.envelope.recordId === jobId,
    );
  for (
    let sweep = 0;
    sweep < 100 && exactPublications().length === 0;
    sweep += 1
  ) {
    const before = publisher.published.length;
    const result = await new InngestTestEngine({
      function: dispatcher,
    }).execute({
      events: [
        { data: { cron: "*/1 * * * *" }, name: "inngest/scheduled.timer" },
      ],
    });
    if (result.error !== undefined) throw new Error("Dispatcher rejected");
    if (publisher.published.length === before) break;
  }
  const published = exactPublications();
  if (published.length !== 1) {
    throw new Error("Expected one exact worker envelope");
  }
  return Object.freeze({
    dispatcherId,
    envelope: published[0]!.envelope,
  });
}

async function runFixture(request: RunRequest) {
  // The authenticated Playwright worker owns and verifies the disposable local
  // Supabase session before this child can be forked. Acquiring that exclusive
  // lifecycle lock again here would reject the worker that already guards us.
  const owner = new Client({
    application_name: "provena_e2e_approval_flow_worker_owner",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  const worker = createDatabase(localWorkerDatabaseUrl, { runtime: "worker" });
  const networkAttempts = { value: 0 };
  try {
    await owner.connect();
    const newest = await owner.query<{ jobId: string; runId: string }>(
      `select run_row.job_run_id as "jobId", run_row.id as "runId"
       from app.sourcing_runs as run_row
       where run_row.role_id = $1::uuid
         and run_row.id = $2::uuid`,
      [request.roleId, request.runId],
    );
    const run = newest.rows[0];
    if (run === undefined) throw new Error("Queued sourcing run not found");

    const dispatched = await dispatch(
      worker,
      run.jobId,
      "provena/sourcing-run.requested.v1",
      networkAttempts,
    );
    const search = new FakeSourcingRunSearch(
      Object.freeze({
        kind: "accepted" as const,
        profiles: syntheticProviderRows(request.resultCount, request.runId),
      }),
      0,
    );
    const client = new Inngest({
      id: "approval-flow-sourcing-worker",
      isDev: true,
      fetch: async () => {
        networkAttempts.value += 1;
        throw new Error("provider_network_forbidden");
      },
    });
    const execute = createExecuteSourcingRun(client, worker, search);
    const executeId = functionId(execute);
    if (executeId !== "execute-sourcing-run-v1") {
      throw new Error("Unexpected sourcing worker registration");
    }
    const executed = await new InngestTestEngine({ function: execute }).execute(
      {
        events: [
          {
            data: dispatched.envelope,
            name: "provena/sourcing-run.requested.v1",
          },
        ],
      },
    );
    if (executed.error !== undefined)
      throw new Error("Sourcing worker rejected");

    let evaluationId: string | null = null;
    let judgeCalls = 0;
    let judgeRequestSizes: number[] = [];
    let state = await owner.query<{ status: string }>(
      "select status from app.sourcing_runs where id = $1::uuid",
      [run.runId],
    );
    if (state.rows[0]?.status === "evaluating") {
      const job = await owner.query<{ id: string }>(
        `select id from app.job_runs
         where job_type = 'evaluate-sourcing-run-v1'
           and idempotency_key = $1::text`,
        [run.runId],
      );
      const evaluationJobId = job.rows[0]?.id;
      if (evaluationJobId === undefined) {
        throw new Error("Evaluation job not found");
      }
      const evaluationDispatch = await dispatch(
        worker,
        evaluationJobId,
        "provena/sourcing-run.evaluation.requested.v1",
        networkAttempts,
      );
      const judge = fixtureJudge(request.judgement);
      const evaluate = createEvaluateSourcingRun(client, worker, judge.port);
      const registeredEvaluationId = functionId(evaluate);
      if (registeredEvaluationId !== "evaluate-sourcing-run-v1") {
        throw new Error("Unexpected evaluation worker registration");
      }
      const evaluated = await new InngestTestEngine({
        function: evaluate,
      }).execute({
        events: [
          {
            data: evaluationDispatch.envelope,
            name: "provena/sourcing-run.evaluation.requested.v1",
          },
        ],
      });
      if (evaluated.error !== undefined) {
        throw new Error("Evaluation worker rejected");
      }
      evaluationId = registeredEvaluationId;
      judgeCalls = judge.requestSizes.length;
      judgeRequestSizes = judge.requestSizes;
      state = await owner.query<{ status: string }>(
        "select status from app.sourcing_runs where id = $1::uuid",
        [run.runId],
      );
    }

    const persisted = await owner.query<{
      candidacyId: string | null;
      contactLeak: boolean;
      profileSchemaVersion: number;
      profileSnapshotId: string | null;
      resultId: string;
    }>(
      `select result_row.id as "resultId",
         result_row.candidacy_id as "candidacyId",
         result_row.profile_snapshot_id as "profileSnapshotId",
         snapshot_row.profile_schema_version as "profileSchemaVersion",
         snapshot_row.profile_json::text like '%must-not-persist-%' as "contactLeak"
       from app.sourcing_run_results as result_row
       join app.person_profile_snapshots as snapshot_row
         on snapshot_row.id = result_row.profile_snapshot_id
       where result_row.sourcing_run_id = $1::uuid
       order by result_row.provider_rank asc`,
      [run.runId],
    );
    if (
      state.rows[0]?.status !==
        (request.judgement === "failed" ||
        request.judgement === "partial_exhausted"
          ? "failed"
          : "completed") ||
      search.requests.length !== 1 ||
      networkAttempts.value !== 0 ||
      persisted.rows.length !== request.resultCount ||
      persisted.rows.some(
        (row) =>
          row.candidacyId === null ||
          row.profileSnapshotId === null ||
          row.contactLeak ||
          // S1 (PRO-300) bumped the normalizer's own persisted schema
          // version 3 -> 4 (20 employment entries, `employmentTruncated`);
          // this real-worker settlement check follows it.
          row.profileSchemaVersion !== 4,
      )
    ) {
      throw new Error("Worker settlement did not persist the expected run");
    }

    return Object.freeze({
      candidacyIds: persisted.rows.map((row) => row.candidacyId!),
      dispatcherFunctionId: dispatched.dispatcherId,
      evaluationFunctionId: evaluationId,
      judgeCalls,
      judgeRequestSizes,
      jobId: run.jobId,
      forbiddenNetworkAttempts: networkAttempts.value,
      profileSchemaVersions: [
        ...new Set(persisted.rows.map((row) => row.profileSchemaVersion)),
      ],
      profileSnapshotIds: persisted.rows.map((row) => row.profileSnapshotId!),
      resultIds: persisted.rows.map((row) => row.resultId),
      returnedCount: persisted.rows.length,
      runId: run.runId,
      searchCalls: search.requests.length,
      searchComposition: "injected_synthetic_fake",
      judgementScenario: request.judgement,
      status: state.rows[0]?.status,
      workerFunctionId: executeId,
    });
  } finally {
    await worker.close().catch(() => undefined);
    await owner.end().catch(() => undefined);
  }
}

async function repairFixture(request: RepairRequest) {
  const owner = new Client({
    application_name: "provena_e2e_sourcing_repair_worker_owner",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  const worker = createDatabase(localWorkerDatabaseUrl, { runtime: "worker" });
  const networkAttempts = { value: 0 };
  try {
    await owner.connect();
    const exact = await owner.query<{ id: string }>(
      `select job_row.id
       from app.job_runs as job_row
       join app.sourcing_runs as run_row on run_row.id = job_row.subject_id
       where job_row.id = $1::uuid
         and job_row.job_type = 'evaluate-sourcing-run-v1'
         and run_row.id = $2::uuid
         and run_row.role_id = $3::uuid`,
      [request.evaluationJobId, request.runId, request.roleId],
    );
    if (exact.rows.length !== 1)
      throw new Error("Repair job identity mismatch");
    const dispatched = await dispatch(
      worker,
      request.evaluationJobId,
      "provena/sourcing-run.evaluation.requested.v1",
      networkAttempts,
    );
    const client = new Inngest({
      id: "approval-flow-sourcing-repair-worker",
      isDev: true,
      fetch: async () => {
        networkAttempts.value += 1;
        throw new Error("provider_network_forbidden");
      },
    });
    const judge = fixtureJudge(request.judgement, request.verdicts);
    const evaluate = createEvaluateSourcingRun(client, worker, judge.port);
    if (functionId(evaluate) !== "evaluate-sourcing-run-v1") {
      throw new Error("Unexpected evaluation worker registration");
    }
    const evaluated = await new InngestTestEngine({
      function: evaluate,
    }).execute({
      events: [
        {
          data: dispatched.envelope,
          name: "provena/sourcing-run.evaluation.requested.v1",
        },
      ],
    });
    if (evaluated.error !== undefined)
      throw new Error("Repair worker rejected");
    const persisted = await owner.query<{
      evaluationId: string | null;
      profileSnapshotId: string;
      resultId: string;
    }>(
      `select result_row.id as "resultId",
         result_row.profile_snapshot_id as "profileSnapshotId",
         evaluation_row.id as "evaluationId"
       from app.sourcing_run_results as result_row
       left join app.candidate_evaluations as evaluation_row
         on evaluation_row.sourcing_run_result_id = result_row.id
       where result_row.sourcing_run_id = $1::uuid
         and result_row.eligibility = 'eligible'
       order by result_row.provider_rank asc, result_row.id asc`,
      [request.runId],
    );
    const status = await owner.query<{
      status: string;
      failure_code: string | null;
    }>(
      `select status, failure_code from app.sourcing_runs where id = $1::uuid`,
      [request.runId],
    );
    const failedJudgement = request.judgement === "failed";
    if (
      status.rows[0]?.status !== (failedJudgement ? "failed" : "completed") ||
      (failedJudgement &&
        (status.rows[0]?.failure_code !== "sourcing_scoring_incomplete" ||
          persisted.rows.length !== 0)) ||
      persisted.rows.some((row) => row.evaluationId === null) ||
      networkAttempts.value !== 0
    )
      throw new Error("Repair did not complete exact saved run");
    return Object.freeze({
      dispatcherFunctionId: dispatched.dispatcherId,
      evaluationFunctionId: "evaluate-sourcing-run-v1",
      evaluationIds: persisted.rows.map((row) => row.evaluationId!),
      evaluationJobId: request.evaluationJobId,
      forbiddenNetworkAttempts: networkAttempts.value,
      judgeCalls: judge.requestSizes.length,
      judgeRequestSizes: judge.requestSizes,
      kind: "repaired",
      profileSnapshotIds: persisted.rows.map((row) => row.profileSnapshotId),
      resultIds: persisted.rows.map((row) => row.resultId),
      runId: request.runId,
      searchCalls: 0,
      status: status.rows[0].status,
    });
  } finally {
    await worker.close().catch(() => undefined);
    await owner.end().catch(() => undefined);
  }
}

function send(message: unknown, exitCode: number): void {
  if (process.send === undefined) process.exit(1);
  process.send(message, (error) => process.exit(error === null ? exitCode : 1));
}

process.once("message", (message: unknown) => {
  const request = parseFixtureRequest(message);
  if (request === null) {
    send({ kind: "error", message: "invalid child request" }, 1);
    return;
  }
  void (
    request.kind === "repair" ? repairFixture(request) : runFixture(request)
  ).then(
    (result) =>
      send(
        { kind: request.kind === "repair" ? "repaired" : "settled", ...result },
        0,
      ),
    (error: unknown) =>
      send(
        {
          kind: "error",
          message:
            error instanceof Error
              ? error.message.slice(0, 500)
              : "unknown worker fixture failure",
        },
        1,
      ),
  );
});
