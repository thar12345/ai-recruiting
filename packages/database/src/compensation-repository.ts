import {
  readCandidateCompensation,
  type CompensationJobPort,
  type CompensationReadPort,
} from "@provena/application";
import { priceModelUsage } from "@provena/domain";

import {
  isRecord,
  normalizeUuidInput,
  readTimestampText,
  readMember,
  readNonEmptyString,
  readRecord,
  readSingleRow,
  readUuid,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

export function createCompensationRepository(
  execute: TriageQueryExecutor,
  createError: () => Error,
): CompensationJobPort & CompensationReadPort {
  async function run<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  }
  async function readValue(query: Promise<unknown>): Promise<unknown> {
    return readSingleRow(await query, ["value"]).value;
  }
  function requiredUuid(value: string): string {
    const normalized = normalizeUuidInput(value);
    if (normalized === null) throw createError();
    return normalized;
  }
  return {
    claimCompensation: (estimateId) =>
      run(async () => {
        const value = await readValue(
          execute`select private.claim_candidate_compensation(${requiredUuid(estimateId)}::uuid) as value`,
        );
        if (isRecord(value) && value.outcome === "claimed") {
          const row = readRecord(value, [
            "outcome",
            "claimToken",
            "snapshot",
            "model",
            "promptTemplate",
            "jsonSchema",
            "reasoningEffort",
            "asOfUtc",
          ]);
          if (!isRecord(row.snapshot) || !isRecord(row.jsonSchema))
            throw createError();
          return {
            outcome: "claimed",
            claimToken: readUuid(row.claimToken),
            snapshot: row.snapshot,
            model: readNonEmptyString(row.model),
            promptTemplate: readNonEmptyString(row.promptTemplate),
            jsonSchema: row.jsonSchema,
            reasoningEffort: readMember(row.reasoningEffort, [
              "minimal",
              "low",
              "medium",
              "high",
            ] as const),
            asOfUtc: readTimestampText(row.asOfUtc),
          };
        }
        if (isRecord(value) && value.outcome === "busy") {
          const row = readRecord(value, ["outcome", "retryAt"]);
          return { outcome: "busy", retryAt: readTimestampText(row.retryAt) };
        }
        return {
          outcome: readMember(readRecord(value, ["outcome"]).outcome, [
            "settled",
            "unavailable",
          ] as const),
        };
      }),
    settleCompensation: (command) =>
      run(async () => {
        const cost =
          command.failureCode === "profile_unavailable"
            ? { status: "calculated" as const, costMicroUsd: 0 }
            : priceModelUsage("openai", "gpt-6-sol", command.usage, new Date());
        const value =
          await readValue(execute`select private.settle_candidate_compensation(
        ${requiredUuid(command.estimateId)}::uuid, ${requiredUuid(command.claimToken)}::uuid,
        ${command.estimate === null ? null : JSON.stringify(command.estimate)}::jsonb,
        ${command.failureCode}::text, ${command.usage?.inputTokens ?? 0}::integer, ${command.usage?.outputTokens ?? 0}::integer,
        ${cost.status === "calculated" ? cost.costMicroUsd : null}::bigint, ${cost.status}::text) as value`);
        return readMember(value, ["settled", "stale"] as const);
      }),
    deadLetterCompensation: (estimateId) =>
      run(async () => {
        const value = await readValue(
          execute`select private.dead_letter_candidate_compensation(${requiredUuid(estimateId)}::uuid) as value`,
        );
        if (isRecord(value) && value.outcome === "busy") {
          const row = readRecord(value, ["outcome", "retryAt"]);
          return { outcome: "busy", retryAt: readTimestampText(row.retryAt) };
        }
        return {
          outcome: readMember(readRecord(value, ["outcome"]).outcome, [
            "settled",
            "not_found",
          ] as const),
        };
      }),
    loadCandidateCompensations: (command) =>
      run(async () => {
        if (
          command.resultIds.length > 100 ||
          !["regular", "autonomous"].includes(command.source)
        )
          return { outcome: "invalid_request" };
        const resultIds = command.resultIds.map(requiredUuid);
        const value =
          await readValue(execute`select private.load_candidate_compensations(
        ${requiredUuid(command.actorMemberId)}::uuid, ${requiredUuid(command.actorAuthUserId)}::uuid,
        ${requiredUuid(command.roleId)}::uuid, ${resultIds}::uuid[], ${command.source}::text) as value`);
        if (!isRecord(value) || value.outcome !== "loaded") {
          return {
            outcome: readMember(readRecord(value, ["outcome"]).outcome, [
              "actor_forbidden",
              "invalid_request",
              "not_found",
            ] as const),
          };
        }
        const row = readRecord(value, ["outcome", "rows"]);
        if (!Array.isArray(row.rows) || row.rows.length > 100)
          throw createError();
        const requested = new Set(resultIds);
        const seen = new Set<string>();
        const rows = row.rows.map((entry: unknown) => {
          const item = readRecord(entry, [
            "resultId",
            "status",
            "estimate",
            "estimatedAt",
          ]);
          const resultId = readUuid(item.resultId);
          if (!requested.has(resultId) || seen.has(resultId))
            throw createError();
          seen.add(resultId);
          const status = readMember(item.status, [
            "pending",
            "estimated",
            "unavailable",
          ] as const);
          const estimate = readCandidateCompensation(item.estimate);
          if (
            (status === "estimated") !== (estimate !== null) ||
            (status !== "estimated" && item.estimate !== null)
          )
            throw createError();
          return {
            resultId,
            status,
            estimate,
            estimatedAt:
              item.estimatedAt === null
                ? null
                : readTimestampText(item.estimatedAt),
          };
        });
        return { outcome: "loaded", rows };
      }),
  };
}
