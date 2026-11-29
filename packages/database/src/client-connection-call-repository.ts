import {
  clientContextSourceGroups,
  isClientConnectionCallOutcome,
  isMcpToolName,
  maximumClientConnectionCallDurationMilliseconds,
} from "@provena/domain";
import type {
  AdmitClientConnectionCallResult,
  ClientConnectionCallPort,
  LoadClientConnectionStatusResult,
  RecordClientConnectionCallResult,
  RecordReportedContextSourcesResult,
} from "@provena/application";

import {
  fail,
  normalizeUuidInput,
  readBoolean,
  readInteger,
  readMember,
  readNonEmptyString,
  readRecord,
  readSingleRow,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

const secondsPerDay = 86_400;

function document(rows: unknown): unknown {
  return readSingleRow(rows, ["value"]).value;
}

function identifier(value: string): string {
  const id = normalizeUuidInput(value);
  if (id === null) fail();
  return id;
}

function outcomeOf(value: unknown): unknown {
  if (typeof value !== "object" || value === null || !("outcome" in value))
    fail();
  return value.outcome;
}

function admitResult(value: unknown): AdmitClientConnectionCallResult {
  const outcome = outcomeOf(value);
  if (outcome === "rate_limited") {
    const row = readRecord(value, ["outcome", "window", "retryAfterSeconds"]);
    return {
      outcome: "rate_limited",
      window: readMember(row.window, ["minute", "day"] as const),
      retryAfterSeconds: readInteger(row.retryAfterSeconds, 1, secondsPerDay),
    };
  }
  return {
    outcome: readMember(readRecord(value, ["outcome"]).outcome, [
      "admitted",
      "not_found",
      "invalid_request",
    ] as const),
  };
}

function recordResult(value: unknown): RecordClientConnectionCallResult {
  return {
    outcome: readMember(readRecord(value, ["outcome"]).outcome, [
      "recorded",
      "not_found",
      "invalid_request",
    ] as const),
  };
}

function statusResult(value: unknown): LoadClientConnectionStatusResult {
  if (outcomeOf(value) === "loaded") {
    const row = readRecord(value, [
      "outcome",
      "companyName",
      "contactName",
      "sourceGroups",
      "openRequest",
    ]);
    if (!Array.isArray(row.sourceGroups)) fail();
    return {
      outcome: "loaded",
      companyName: readNonEmptyString(row.companyName),
      contactName: readNonEmptyString(row.contactName),
      sourceGroups: row.sourceGroups.map((group) =>
        readMember(group, clientContextSourceGroups),
      ),
      openRequest: readBoolean(row.openRequest),
    };
  }
  return {
    outcome: readMember(readRecord(value, ["outcome"]).outcome, [
      "not_found",
      "invalid_request",
    ] as const),
  };
}

function reportedSourcesResult(
  value: unknown,
): RecordReportedContextSourcesResult {
  if (outcomeOf(value) === "recorded") {
    const row = readRecord(value, ["outcome", "reportedSourceGroups"]);
    if (!Array.isArray(row.reportedSourceGroups)) fail();
    const groups = row.reportedSourceGroups.map((group) =>
      readMember(group, clientContextSourceGroups),
    );
    if (new Set(groups).size !== groups.length) fail();
    return { outcome: "recorded", sourceGroups: groups };
  }
  return {
    outcome: readMember(readRecord(value, ["outcome"]).outcome, [
      "not_found",
      "invalid_request",
    ] as const),
  };
}

/**
 * The worker doors behind a connector tool call. Nothing here takes an
 * argument or a result of a tool: the log gets a tool name, a closed outcome
 * and a duration, and the readers check every key of what comes back.
 */
export function createClientConnectionCallRepository(
  execute: TriageQueryExecutor,
  createError: () => Error,
): ClientConnectionCallPort {
  async function run<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  }
  return {
    admitClientConnectionCall: (command) =>
      run(async () =>
        admitResult(
          document(
            await execute`select private.admit_client_connection_call(${identifier(command.connectionId)}::uuid, ${identifier(command.companyId)}::uuid) as value`,
          ),
        ),
      ),
    recordClientConnectionCall: (command) =>
      run(async () => {
        if (
          !isMcpToolName(command.tool) ||
          !isClientConnectionCallOutcome(command.outcome) ||
          !Number.isInteger(command.durationMs) ||
          command.durationMs < 0 ||
          command.durationMs > maximumClientConnectionCallDurationMilliseconds
        ) {
          fail();
        }
        return recordResult(
          document(
            await execute`select private.record_client_connection_call(${identifier(command.connectionId)}::uuid, ${identifier(command.companyId)}::uuid, ${command.tool}::text, ${command.outcome}::text, ${command.durationMs}::integer, ${identifier(command.correlationId)}::uuid) as value`,
          ),
        );
      }),
    loadClientConnectionStatus: (command) =>
      run(async () =>
        statusResult(
          document(
            await execute`select private.load_client_connection_status(${identifier(command.connectionId)}::uuid, ${identifier(command.companyId)}::uuid) as value`,
          ),
        ),
      ),
    recordReportedContextSources: (command) =>
      run(async () =>
        reportedSourcesResult(
          document(
            await execute`select private.record_reported_context_sources(${identifier(command.connectionId)}::uuid, ${identifier(command.companyId)}::uuid, ${[...command.sourceGroups]}::text[]) as value`,
          ),
        ),
      ),
  };
}
