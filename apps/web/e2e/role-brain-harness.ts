import { randomUUID } from "node:crypto";

import {
  runRoleBrainGeneration,
  type RoleBrainExtractorPort,
} from "@provena/application";
import { createDatabase } from "@provena/database";
import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import { localWorkerDatabaseUrl } from "../../../scripts/local/environment.js";

const harnessFailureMessage = "Synthetic Role Brain worker failed.";

type HarnessFailureStage = "database" | "extract" | "find";

class HarnessError extends Error {
  constructor(
    readonly stage: HarnessFailureStage,
    options?: ErrorOptions,
  ) {
    super(harnessFailureMessage, options);
  }
}

type HarnessRequest = Readonly<{
  kind: "settle";
  roleId: string;
  scenario: "full" | "provider_unavailable";
}>;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

function isRequest(value: unknown): value is HarnessRequest {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const request = value as Record<string, unknown>;
  return (
    Object.keys(request).sort().join(",") === "kind,roleId,scenario" &&
    request.kind === "settle" &&
    typeof request.roleId === "string" &&
    uuidPattern.test(request.roleId) &&
    (request.scenario === "full" || request.scenario === "provider_unavailable")
  );
}

const notCovered = Object.freeze({ coverage: "not_covered", items: [] });

/** A provider answer that cites the transcript's first line, or a failure that is not retried. */
function extractorFor(scenario: HarnessRequest["scenario"]) {
  const requests: number[] = [];
  const extractor: RoleBrainExtractorPort = {
    extract: (request) => {
      requests.push(request.transcriptLines.length);
      const first = request.transcriptLines[0];
      if (scenario === "provider_unavailable" || first === undefined) {
        return Promise.resolve({
          errorCode: "provider_unavailable" as const,
          outcome: "failed" as const,
          retryable: false,
        });
      }
      return Promise.resolve({
        inputTokenCount: 10,
        outcome: "succeeded" as const,
        output: {
          anti_pattern: notCovered,
          location_rule: notCovered,
          must_have: {
            coverage: "covered",
            items: [
              {
                displayText: "Synthetic must-have from the transcript",
                evidenceLineNumbers: [first.lineNumber],
              },
              {
                displayText: "Synthetic second must-have",
                evidenceLineNumbers: [first.lineNumber],
              },
            ],
          },
          nice_to_have: notCovered,
          salary_band: notCovered,
          selling_point: notCovered,
          seniority: notCovered,
          target_background: notCovered,
          target_company: notCovered,
        },
        outputTokenCount: 5,
        usage: null,
      });
    },
  };
  return { extractor, requests };
}

async function findPendingJob(roleId: string): Promise<string> {
  const owner = new Client({
    application_name: "provena_e2e_role_brain_worker",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  try {
    await owner.connect();
    await owner.query("begin transaction read only");
    await owner.query("set local role provena_migrator");
    const selection = await owner.query<{ job_id: string }>(
      `select job_row.id::text as job_id
       from app.role_brains as brain_row
       join app.job_runs as job_row on job_row.subject_id = brain_row.id
       where brain_row.role_id = $1::uuid
         and job_row.job_type = 'generate-role-brain-v1'
         and job_row.subject_type = 'role_brain'
         and job_row.status = 'pending'::app.work_status
       order by job_row.attempt_number desc, job_row.created_at desc,
         job_row.id desc
       limit 1`,
      [roleId],
    );
    await owner.query("commit");
    const pending = selection.rows[0];
    if (pending === undefined) throw new Error(harnessFailureMessage);
    return pending.job_id;
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw new HarnessError("find", { cause: error });
  } finally {
    await owner.end().catch(() => undefined);
  }
}

/** Run the real fenced worker command against local PostgreSQL with an explicit fake extractor. */
export async function settleLatestRoleBrainJob(
  roleId: string,
  scenario: HarnessRequest["scenario"],
) {
  const jobId = await findPendingJob(roleId);
  const database = (() => {
    try {
      return createDatabase(localWorkerDatabaseUrl, { runtime: "worker" });
    } catch (error) {
      throw new HarnessError("database", { cause: error });
    }
  })();
  try {
    const { extractor, requests } = extractorFor(scenario);
    const result = await runRoleBrainGeneration(
      database,
      extractor,
      jobId,
      randomUUID(),
    ).catch((error: unknown) => {
      throw new HarnessError("extract", { cause: error });
    });
    return Object.freeze({
      outcome: result.outcome,
      providerRequestCount: requests.length,
    });
  } finally {
    await database.close().catch(() => undefined);
  }
}

function sendResult(message: unknown, exitCode: number): void {
  if (process.send === undefined) process.exit(1);
  process.send(message, (error) => process.exit(error === null ? exitCode : 1));
}

process.once("message", (message: unknown) => {
  if (!isRequest(message)) {
    sendResult({ kind: "error" }, 1);
    return;
  }
  void settleLatestRoleBrainJob(message.roleId, message.scenario).then(
    (settled) => sendResult({ kind: "settled", ...settled }, 0),
    (error: unknown) =>
      sendResult(
        {
          kind: "error",
          stage: error instanceof HarnessError ? error.stage : "database",
        },
        1,
      ),
  );
});
