import {
  agentRoleBriefBrainStates,
  agentRoleBriefMaximumItems,
  agentRoleBriefReadItemLength,
  agentRoleBriefReadJobDescriptionLength,
  agentSourcingPacksMaximumLimit,
  agentSourcingResultsMaximumResultIds,
  agentSourcingRunStatuses,
} from "@provena/application";
import type {
  AgentSourcingDecisionCounts,
  AgentSourcingFeedback,
  AgentSourcingFeedbackCommand,
  AgentSourcingFeedbackOutcome,
  AgentSourcingFeedbackPort,
  AgentSourcingThreadCommand,
  AgentSourcingThreadOutcome,
  AgentSourcingThreadPort,
  AgentPackSuppressionCommand,
  AgentPackSuppressionOutcome,
  AgentPackSuppressionPort,
  AgentRoleBrief,
  AgentRoleBriefActor,
  AgentRoleBriefItem,
  AgentRoleBriefOutcome,
  AgentRoleBriefPort,
  AgentSourcingPackRequirement,
  AgentSourcingPackRow,
  AgentSourcingPacksCommand,
  AgentSourcingPacksOutcome,
  AgentSourcingResultRow,
  AgentSourcingResultsCommand,
  AgentSourcingResultsOutcome,
  SourcingPacksPort,
} from "@provena/application";
import { roleLifecycleStatuses } from "@provena/domain";

import { readChecklistEvidence } from "./sourcing-run-repository.ts";

/**
 * Adapts the agent sourcing read doors (`private.load_agent_sourcing_packs`,
 * `private.load_agent_sourcing_results`, `private.load_agent_role_brief`, the
 * pack panel's `private.load_agent_pack_suppression` and a chat search's
 * `private.load_agent_sourcing_thread` and `private.load_agent_sourcing_feedback`)
 * to their application ports. Every key is
 * checked exactly and every returned value is held to what the command asked
 * for, so a database this adapter was not written for is refused rather than
 * half-read.
 */
export type AgentSourcingReadQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const packsRefusals: ReadonlySet<string> = new Set([
  "actor_forbidden",
  "invalid_request",
  "role_not_found",
  "run_not_found",
]);
const briefRefusals: ReadonlySet<string> = new Set([
  "actor_forbidden",
  "invalid_request",
  "role_not_found",
]);
const runStatuses: ReadonlySet<string> = new Set(agentSourcingRunStatuses);
const packSources: ReadonlySet<string> = new Set([
  "crust_search",
  "exa_search",
]);
const jobDescriptionSourceKinds: ReadonlySet<string> = new Set([
  "pasted_text",
  "uploaded_file",
  "url",
]);
const maximumPackRequirements = 12;
const maximumRequirementLabelLength = 200;

const packsQueryKeys = ["outcome", "packsJson", "totalCount"] as const;
const packKeys = [
  "createdAt",
  "matchCount",
  "nearMissCount",
  "readable",
  "requirements",
  "runId",
  "runNumber",
  "source",
  "status",
  "strategyId",
  "strategyVersionId",
  "threadNumber",
] as const;
const requirementKeys = ["id", "label", "protected"] as const;
const resultsQueryKeys = [
  "band",
  "checklistEvidence",
  "outcome",
  "personId",
  "resultId",
] as const;
const suppressionQueryKeys = [
  "approvedCount",
  "approvedSuppressedCount",
  "outcome",
  "suppressedResultIds",
] as const;
const briefQueryKeys = ["briefJson", "outcome"] as const;
const briefKeys = [
  "companyBrain",
  "companyId",
  "companyName",
  "companySlug",
  "jobDescription",
  "roleBrain",
  "roleId",
  "roleStatus",
  "roleTitle",
] as const;
const roleBrainKeys = [
  "itemCount",
  "items",
  "state",
  "versionId",
  "versionNumber",
] as const;
const companyBrainKeys = [
  "itemCount",
  "items",
  "versionId",
  "versionNumber",
] as const;
const itemKeys = ["ordinal", "section", "text", "truncated"] as const;
const jobDescriptionKeys = [
  "characterCount",
  "fetchStatus",
  "sourceKind",
  "text",
  "truncated",
  "versionId",
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
): boolean {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return (
    actual.length === expected.length &&
    actual.every((key, index) => key === expected[index])
  );
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function readUuid(value: unknown): string {
  if (typeof value !== "string" || !canonicalUuidPattern.test(value)) {
    throw new Error("Invalid agent sourcing identifier.");
  }
  return value;
}

function readNullableUuid(value: unknown): string | null {
  return value === null ? null : readUuid(value);
}

/**
 * Characters as the database counts them in `left()` and `char_length()`: code
 * points, not the UTF-16 units of `String.length`, which counts an astral
 * character such as an emoji twice.
 */
function characterLength(value: string): number {
  return Array.from(value).length;
}

function readText(value: unknown, maximum: number): string {
  if (typeof value !== "string" || characterLength(value) > maximum) {
    throw new Error("Invalid agent sourcing text.");
  }
  return value;
}

function readCount(value: unknown): number {
  if (!isCount(value)) throw new Error("Invalid agent sourcing count.");
  return value;
}

function isActorWellFormed(command: AgentRoleBriefActor): boolean {
  return (
    canonicalUuidPattern.test(command.actorMemberId) &&
    canonicalUuidPattern.test(command.actorAuthUserId)
  );
}

function readRequirements(
  value: unknown,
): readonly AgentSourcingPackRequirement[] | null {
  if (value === null) return null;
  if (!Array.isArray(value) || value.length > maximumPackRequirements) {
    throw new Error("Invalid pack requirements.");
  }
  const seen = new Set<string>();
  return Object.freeze(
    value.map((item): AgentSourcingPackRequirement => {
      if (
        !isRecord(item) ||
        !hasExactKeys(item, requirementKeys) ||
        typeof item.id !== "string" ||
        item.id === "" ||
        seen.has(item.id) ||
        typeof item.label !== "string" ||
        item.label.length > maximumRequirementLabelLength ||
        typeof item.protected !== "boolean"
      ) {
        throw new Error("Invalid pack requirement.");
      }
      seen.add(item.id);
      return Object.freeze({
        id: item.id,
        label: item.label,
        protected: item.protected,
      });
    }),
  );
}

function readPack(
  value: unknown,
  command: AgentSourcingPacksCommand,
): AgentSourcingPackRow {
  if (!isRecord(value) || !hasExactKeys(value, packKeys)) {
    throw new Error("Invalid pack.");
  }
  const createdAt =
    typeof value.createdAt === "string" ? new Date(value.createdAt) : null;
  if (
    createdAt === null ||
    Number.isNaN(createdAt.getTime()) ||
    typeof value.source !== "string" ||
    !packSources.has(value.source) ||
    typeof value.status !== "string" ||
    !runStatuses.has(value.status) ||
    typeof value.readable !== "boolean"
  ) {
    throw new Error("Invalid pack.");
  }
  const runNumber = readCount(value.runNumber);
  const threadNumber = readCount(value.threadNumber);
  if (runNumber < 1 || threadNumber < 1) throw new Error("Invalid pack.");
  const requirements = readRequirements(value.requirements);
  // The requirements come back for one run and for no other read.
  if ((command.runId === null) !== (requirements === null)) {
    throw new Error("Pack requirements do not match the request.");
  }
  const pack = Object.freeze({
    createdAt,
    matchCount: readCount(value.matchCount),
    nearMissCount: readCount(value.nearMissCount),
    readable: value.readable,
    requirements,
    runId: readUuid(value.runId),
    runNumber,
    source: value.source as AgentSourcingPackRow["source"],
    status: value.status as AgentSourcingPackRow["status"],
    strategyId: readUuid(value.strategyId),
    strategyVersionId: readUuid(value.strategyVersionId),
    threadNumber,
  });
  if (command.runId !== null && pack.runId !== command.runId.toLowerCase()) {
    throw new Error("Pack is not the one asked for.");
  }
  return pack;
}

function readPacks(
  row: Record<string, unknown>,
  command: AgentSourcingPacksCommand,
): AgentSourcingPacksOutcome {
  if (!Array.isArray(row.packsJson) || !isCount(row.totalCount)) {
    throw new Error("Invalid packs result.");
  }
  const packs = row.packsJson.map((item) => readPack(item, command));
  const limit = command.runId === null ? command.limit : 1;
  if (
    packs.length > limit ||
    packs.length > row.totalCount ||
    new Set(packs.map((pack) => pack.runId)).size !== packs.length ||
    packs.some(
      (pack, index) =>
        index > 0 && pack.runNumber >= (packs[index - 1]?.runNumber ?? 0),
    )
  ) {
    throw new Error("Invalid packs list.");
  }
  return Object.freeze({
    outcome: "loaded" as const,
    packs: Object.freeze(packs),
    totalCount: row.totalCount,
  });
}

export function createAgentSourcingPacksRepository(
  execute: AgentSourcingReadQueryExecutor,
  createError: () => Error = () =>
    new Error("Agent sourcing packs database unavailable."),
): Pick<SourcingPacksPort, "loadAgentSourcingPacks"> {
  return Object.freeze({
    async loadAgentSourcingPacks(
      command: AgentSourcingPacksCommand,
    ): Promise<AgentSourcingPacksOutcome> {
      try {
        if (
          !isActorWellFormed(command) ||
          !canonicalUuidPattern.test(command.roleId) ||
          (command.runId !== null &&
            !canonicalUuidPattern.test(command.runId)) ||
          !Number.isSafeInteger(command.limit) ||
          command.limit < 1 ||
          command.limit > agentSourcingPacksMaximumLimit
        ) {
          return Object.freeze({ outcome: "invalid_request" as const });
        }
        const rows = await execute`select outcome, total_count as "totalCount",
          packs_json as "packsJson"
          from private.load_agent_sourcing_packs(
            ${command.actorMemberId}::uuid, ${command.actorAuthUserId}::uuid,
            ${command.roleId}::uuid, ${command.runId}::uuid, ${command.limit}::integer)`;
        if (!Array.isArray(rows) || rows.length !== 1) {
          throw new Error("Invalid packs result.");
        }
        const row: unknown = rows[0];
        if (
          !isRecord(row) ||
          !hasExactKeys(row, packsQueryKeys) ||
          typeof row.outcome !== "string"
        ) {
          throw new Error("Invalid packs result shape.");
        }
        if (row.outcome !== "loaded") {
          if (
            !packsRefusals.has(row.outcome) ||
            row.packsJson !== null ||
            row.totalCount !== null
          ) {
            throw new Error("Invalid packs refusal.");
          }
          return Object.freeze({
            outcome: row.outcome as Exclude<
              AgentSourcingPacksOutcome["outcome"],
              "loaded"
            >,
          });
        }
        return readPacks(row, command);
      } catch {
        throw createError();
      }
    },
  });
}

function readResultRow(
  row: Record<string, unknown>,
  command: AgentSourcingResultsCommand,
): AgentSourcingResultRow {
  if (row.outcome !== "loaded") {
    throw new Error("Invalid pack results envelope.");
  }
  const resultId = readUuid(row.resultId);
  if (
    !command.resultIds.some(
      (id) => id.toLowerCase() === resultId.toLowerCase(),
    ) ||
    (row.band !== "match" && row.band !== "near_miss")
  ) {
    throw new Error("Pack results name an unexpected result.");
  }
  return Object.freeze({
    band: row.band,
    checklistEvidence:
      row.checklistEvidence === null
        ? null
        : readChecklistEvidence(row.checklistEvidence),
    personId: readUuid(row.personId),
    resultId,
  });
}

export function createAgentSourcingResultsRepository(
  execute: AgentSourcingReadQueryExecutor,
  createError: () => Error = () =>
    new Error("Agent sourcing results database unavailable."),
): Pick<SourcingPacksPort, "loadAgentSourcingResults"> {
  return Object.freeze({
    async loadAgentSourcingResults(
      command: AgentSourcingResultsCommand,
    ): Promise<AgentSourcingResultsOutcome> {
      try {
        if (
          !isActorWellFormed(command) ||
          !canonicalUuidPattern.test(command.roleId) ||
          !canonicalUuidPattern.test(command.runId) ||
          !Array.isArray(command.resultIds) ||
          command.resultIds.length < 1 ||
          command.resultIds.length > agentSourcingResultsMaximumResultIds ||
          command.resultIds.some(
            (id) => typeof id !== "string" || !canonicalUuidPattern.test(id),
          )
        ) {
          return Object.freeze({ outcome: "invalid_request" as const });
        }
        const rows = await execute`select outcome, result_id as "resultId",
          person_id as "personId", band, checklist_evidence as "checklistEvidence"
          from private.load_agent_sourcing_results(
            ${command.actorMemberId}::uuid, ${command.actorAuthUserId}::uuid,
            ${command.roleId}::uuid, ${command.runId}::uuid,
            ${command.resultIds}::uuid[])`;
        if (!Array.isArray(rows) || rows.length === 0) {
          throw new Error("Empty pack results.");
        }
        for (const row of rows) {
          if (!isRecord(row) || !hasExactKeys(row, resultsQueryKeys)) {
            throw new Error("Invalid pack results shape.");
          }
        }
        const first = rows[0] as Record<string, unknown>;
        if (typeof first.outcome !== "string") {
          throw new Error("Invalid pack results outcome.");
        }
        if (first.outcome !== "loaded") {
          if (
            rows.length !== 1 ||
            !packsRefusals.has(first.outcome) ||
            first.resultId !== null ||
            first.personId !== null ||
            first.band !== null ||
            first.checklistEvidence !== null
          ) {
            throw new Error("Invalid pack results refusal.");
          }
          return Object.freeze({
            outcome: first.outcome as Exclude<
              AgentSourcingResultsOutcome["outcome"],
              "loaded"
            >,
          });
        }
        if (
          first.resultId !== null ||
          first.personId !== null ||
          first.band !== null ||
          first.checklistEvidence !== null
        ) {
          throw new Error("Pack results marker carries a result.");
        }
        const results = rows
          .slice(1)
          .map((row) => readResultRow(row as Record<string, unknown>, command));
        if (
          new Set(results.map((result) => result.resultId.toLowerCase()))
            .size !== results.length
        ) {
          throw new Error("Pack results name a result twice.");
        }
        return Object.freeze({
          outcome: "loaded" as const,
          rows: Object.freeze(results),
        });
      } catch {
        throw createError();
      }
    },
  });
}

function readSuppression(
  row: Record<string, unknown>,
  command: AgentPackSuppressionCommand,
): AgentPackSuppressionOutcome {
  const approvedCount = readCount(row.approvedCount);
  const approvedSuppressedCount = readCount(row.approvedSuppressedCount);
  if (
    approvedSuppressedCount > approvedCount ||
    !Array.isArray(row.suppressedResultIds)
  ) {
    throw new Error("Invalid pack suppression counts.");
  }
  const asked = new Set(command.resultIds.map((id) => id.toLowerCase()));
  const suppressed = row.suppressedResultIds.map((id) =>
    readUuid(id).toLowerCase(),
  );
  // A result the request did not name is the database answering another
  // question, so it is refused rather than passed on as a label.
  if (
    new Set(suppressed).size !== suppressed.length ||
    suppressed.some((id) => !asked.has(id))
  ) {
    throw new Error("Pack suppression names an unexpected result.");
  }
  return Object.freeze({
    approvedCount,
    approvedSuppressedCount,
    outcome: "loaded" as const,
    suppressedResultIds: Object.freeze(suppressed),
  });
}

export function createAgentPackSuppressionRepository(
  execute: AgentSourcingReadQueryExecutor,
  createError: () => Error = () =>
    new Error("Agent pack suppression database unavailable."),
): AgentPackSuppressionPort {
  return Object.freeze({
    async loadAgentPackSuppression(
      command: AgentPackSuppressionCommand,
    ): Promise<AgentPackSuppressionOutcome> {
      try {
        if (
          !isActorWellFormed(command) ||
          !canonicalUuidPattern.test(command.roleId) ||
          !canonicalUuidPattern.test(command.runId) ||
          !Array.isArray(command.resultIds) ||
          command.resultIds.length > agentSourcingResultsMaximumResultIds ||
          command.resultIds.some(
            (id) => typeof id !== "string" || !canonicalUuidPattern.test(id),
          )
        ) {
          return Object.freeze({ outcome: "invalid_request" as const });
        }
        const rows = await execute`select outcome,
          suppressed_result_ids as "suppressedResultIds",
          approved_count as "approvedCount",
          approved_suppressed_count as "approvedSuppressedCount"
          from private.load_agent_pack_suppression(
            ${command.actorMemberId}::uuid, ${command.actorAuthUserId}::uuid,
            ${command.roleId}::uuid, ${command.runId}::uuid,
            ${command.resultIds}::uuid[])`;
        if (!Array.isArray(rows) || rows.length !== 1) {
          throw new Error("Invalid pack suppression result.");
        }
        const row: unknown = rows[0];
        if (
          !isRecord(row) ||
          !hasExactKeys(row, suppressionQueryKeys) ||
          typeof row.outcome !== "string"
        ) {
          throw new Error("Invalid pack suppression result shape.");
        }
        if (row.outcome !== "loaded") {
          if (
            !packsRefusals.has(row.outcome) ||
            row.suppressedResultIds !== null ||
            row.approvedCount !== null ||
            row.approvedSuppressedCount !== null
          ) {
            throw new Error("Invalid pack suppression refusal.");
          }
          return Object.freeze({
            outcome: row.outcome as Exclude<
              AgentPackSuppressionOutcome["outcome"],
              "loaded"
            >,
          });
        }
        return readSuppression(row, command);
      } catch {
        throw createError();
      }
    },
  });
}

function readItems(
  value: unknown,
  count: number,
): readonly AgentRoleBriefItem[] {
  if (!Array.isArray(value) || value.length > agentRoleBriefMaximumItems) {
    throw new Error("Invalid brief items.");
  }
  if (value.length > count)
    throw new Error("Brief holds more items than it counts.");
  return Object.freeze(
    value.map((item): AgentRoleBriefItem => {
      if (
        !isRecord(item) ||
        !hasExactKeys(item, itemKeys) ||
        typeof item.truncated !== "boolean"
      ) {
        throw new Error("Invalid brief item.");
      }
      const text = readText(item.text, agentRoleBriefReadItemLength);
      // The door cuts exactly at its limit, so a cut text is that long.
      if (
        item.truncated &&
        characterLength(text) !== agentRoleBriefReadItemLength
      ) {
        throw new Error("Brief item truncation does not match its text.");
      }
      return Object.freeze({
        ordinal: readCount(item.ordinal),
        section: readText(item.section, 64),
        text,
        truncated: item.truncated,
      });
    }),
  );
}

function readBrief(
  value: unknown,
  command: AgentRoleBriefActor & Readonly<{ roleId: string }>,
): AgentRoleBrief {
  if (!isRecord(value) || !hasExactKeys(value, briefKeys)) {
    throw new Error("Invalid Role brief.");
  }
  const { companyBrain, jobDescription, roleBrain } = value;
  if (
    !isRecord(roleBrain) ||
    !hasExactKeys(roleBrain, roleBrainKeys) ||
    !isRecord(companyBrain) ||
    !hasExactKeys(companyBrain, companyBrainKeys) ||
    typeof roleBrain.state !== "string" ||
    !(agentRoleBriefBrainStates as readonly string[]).includes(
      roleBrain.state,
    ) ||
    typeof value.roleStatus !== "string" ||
    !(roleLifecycleStatuses as readonly string[]).includes(value.roleStatus)
  ) {
    throw new Error("Invalid Role brief.");
  }
  const roleItemCount = readCount(roleBrain.itemCount);
  const companyItemCount = readCount(companyBrain.itemCount);
  let job: AgentRoleBrief["jobDescription"] = null;
  if (jobDescription !== null) {
    if (
      !isRecord(jobDescription) ||
      !hasExactKeys(jobDescription, jobDescriptionKeys) ||
      typeof jobDescription.sourceKind !== "string" ||
      !jobDescriptionSourceKinds.has(jobDescription.sourceKind) ||
      typeof jobDescription.truncated !== "boolean"
    ) {
      throw new Error("Invalid job description.");
    }
    const characterCount = readCount(jobDescription.characterCount);
    job = Object.freeze({
      characterCount,
      fetchStatus: readText(jobDescription.fetchStatus, 32),
      sourceKind: jobDescription.sourceKind as NonNullable<
        AgentRoleBrief["jobDescription"]
      >["sourceKind"],
      text:
        jobDescription.text === null
          ? null
          : readText(
              jobDescription.text,
              agentRoleBriefReadJobDescriptionLength,
            ),
      truncated: jobDescription.truncated,
      versionId: readUuid(jobDescription.versionId),
    });
    if (
      job.truncated !==
      characterCount > agentRoleBriefReadJobDescriptionLength
    ) {
      throw new Error("Job description truncation does not match its length.");
    }
  }
  const brief = Object.freeze({
    companyBrain: Object.freeze({
      itemCount: companyItemCount,
      items: readItems(companyBrain.items, companyItemCount),
      versionId: readNullableUuid(companyBrain.versionId),
      versionNumber:
        companyBrain.versionNumber === null
          ? null
          : readCount(companyBrain.versionNumber),
    }),
    companyId: readUuid(value.companyId),
    companyName: readText(value.companyName, 500),
    companySlug: readText(value.companySlug, 200),
    jobDescription: job,
    roleBrain: Object.freeze({
      itemCount: roleItemCount,
      items: readItems(roleBrain.items, roleItemCount),
      state: roleBrain.state as AgentRoleBrief["roleBrain"]["state"],
      versionId: readNullableUuid(roleBrain.versionId),
      versionNumber:
        roleBrain.versionNumber === null
          ? null
          : readCount(roleBrain.versionNumber),
    }),
    roleId: readUuid(value.roleId),
    roleStatus: value.roleStatus as AgentRoleBrief["roleStatus"],
    roleTitle: readText(value.roleTitle, 500),
  });
  if (brief.roleId !== command.roleId.toLowerCase()) {
    throw new Error("Role brief is not the one asked for.");
  }
  return brief;
}

export function createAgentRoleBriefRepository(
  execute: AgentSourcingReadQueryExecutor,
  createError: () => Error = () =>
    new Error("Agent Role brief database unavailable."),
): AgentRoleBriefPort {
  return Object.freeze({
    async loadAgentRoleBrief(
      command: AgentRoleBriefActor & Readonly<{ roleId: string }>,
    ): Promise<AgentRoleBriefOutcome> {
      try {
        if (
          !isActorWellFormed(command) ||
          !canonicalUuidPattern.test(command.roleId)
        ) {
          return Object.freeze({ outcome: "invalid_request" as const });
        }
        const rows = await execute`select outcome, brief_json as "briefJson"
          from private.load_agent_role_brief(
            ${command.actorMemberId}::uuid, ${command.actorAuthUserId}::uuid,
            ${command.roleId}::uuid)`;
        if (!Array.isArray(rows) || rows.length !== 1) {
          throw new Error("Invalid Role brief result.");
        }
        const row: unknown = rows[0];
        if (
          !isRecord(row) ||
          !hasExactKeys(row, briefQueryKeys) ||
          typeof row.outcome !== "string"
        ) {
          throw new Error("Invalid Role brief result shape.");
        }
        if (row.outcome !== "loaded") {
          if (!briefRefusals.has(row.outcome) || row.briefJson !== null) {
            throw new Error("Invalid Role brief refusal.");
          }
          return Object.freeze({
            outcome: row.outcome as Exclude<
              AgentRoleBriefOutcome["outcome"],
              "loaded"
            >,
          });
        }
        return Object.freeze({
          brief: readBrief(row.briefJson, command),
          outcome: "loaded" as const,
        });
      } catch {
        throw createError();
      }
    },
  });
}

const threadRefusals: ReadonlySet<string> = new Set([
  "actor_forbidden",
  "invalid_request",
  "no_thread",
  "not_found",
  "role_not_found",
]);
const feedbackRefusals: ReadonlySet<string> = new Set([
  "actor_forbidden",
  "invalid_request",
  "no_search",
  "not_found",
  "role_not_found",
  "run_not_found",
]);
const threadQueryKeys = [
  "currentVersionBriefId",
  "currentVersionId",
  "outcome",
  "strategyId",
] as const;
const feedbackQueryKeys = ["feedbackJson", "outcome"] as const;
const feedbackKeys = [
  "brainReasons",
  "customCounts",
  "decided",
  "packId",
  "runCount",
  "standardReasons",
] as const;
const decidedKeys = ["approved", "rejected"] as const;
const countsKeys = ["agentBatch", "oneByOne"] as const;
const standardReasonKeys = ["code", "counts"] as const;
const brainReasonKeys = ["counts", "itemId", "text"] as const;
const standardReasonCodes: ReadonlySet<string> = new Set([
  "already_done_exact_role",
  "tenure_too_long",
  "too_junior",
  "too_senior",
  "wrong_industry",
]);
const maximumStandardReasons = standardReasonCodes.size;
const maximumBrainReasons = 10;
const maximumBrainReasonTextLength = 200;

export function createAgentSourcingThreadRepository(
  execute: AgentSourcingReadQueryExecutor,
  createError: () => Error = () =>
    new Error("Agent sourcing thread database unavailable."),
): AgentSourcingThreadPort {
  return Object.freeze({
    async loadAgentSourcingThread(
      command: AgentSourcingThreadCommand,
    ): Promise<AgentSourcingThreadOutcome> {
      try {
        if (
          !isActorWellFormed(command) ||
          !canonicalUuidPattern.test(command.conversationId) ||
          !canonicalUuidPattern.test(command.roleId)
        ) {
          return Object.freeze({ outcome: "invalid_request" as const });
        }
        const rows = await execute`select outcome,
          strategy_id as "strategyId",
          current_version_id as "currentVersionId",
          current_version_brief_id as "currentVersionBriefId"
          from private.load_agent_sourcing_thread(
            ${command.actorMemberId}::uuid, ${command.actorAuthUserId}::uuid,
            ${command.conversationId}::uuid, ${command.roleId}::uuid)`;
        if (!Array.isArray(rows) || rows.length !== 1) {
          throw new Error("Invalid sourcing thread result.");
        }
        const row: unknown = rows[0];
        if (
          !isRecord(row) ||
          !hasExactKeys(row, threadQueryKeys) ||
          typeof row.outcome !== "string"
        ) {
          throw new Error("Invalid sourcing thread result shape.");
        }
        if (row.outcome !== "loaded") {
          if (
            !threadRefusals.has(row.outcome) ||
            row.strategyId !== null ||
            row.currentVersionId !== null ||
            row.currentVersionBriefId !== null
          ) {
            throw new Error("Invalid sourcing thread refusal.");
          }
          return Object.freeze({
            outcome: row.outcome as Exclude<
              AgentSourcingThreadOutcome["outcome"],
              "loaded"
            >,
          });
        }
        return Object.freeze({
          currentVersionBriefId: readNullableUuid(row.currentVersionBriefId),
          currentVersionId: readNullableUuid(row.currentVersionId),
          outcome: "loaded" as const,
          strategyId: readUuid(row.strategyId),
        });
      } catch {
        throw createError();
      }
    },
  });
}

function readCounts(value: unknown): AgentSourcingDecisionCounts {
  if (!isRecord(value) || !hasExactKeys(value, countsKeys)) {
    throw new Error("Invalid decision counts.");
  }
  return Object.freeze({
    agentBatch: readCount(value.agentBatch),
    oneByOne: readCount(value.oneByOne),
  });
}

function readFeedback(value: unknown): AgentSourcingFeedback {
  if (!isRecord(value) || !hasExactKeys(value, feedbackKeys)) {
    throw new Error("Invalid sourcing feedback.");
  }
  const { decided } = value;
  if (
    !isRecord(decided) ||
    !hasExactKeys(decided, decidedKeys) ||
    !Array.isArray(value.standardReasons) ||
    value.standardReasons.length > maximumStandardReasons ||
    !Array.isArray(value.brainReasons) ||
    value.brainReasons.length > maximumBrainReasons
  ) {
    throw new Error("Invalid sourcing feedback shape.");
  }
  const runCount = readCount(value.runCount);
  const approved = readCounts(decided.approved);
  const rejected = readCounts(decided.rejected);
  const customCounts = readCounts(value.customCounts);
  const standardReasons = value.standardReasons.map((reason: unknown) => {
    if (
      !isRecord(reason) ||
      !hasExactKeys(reason, standardReasonKeys) ||
      typeof reason.code !== "string" ||
      !standardReasonCodes.has(reason.code)
    ) {
      throw new Error("Invalid standard reason.");
    }
    return Object.freeze({
      code: reason.code,
      counts: readCounts(reason.counts),
    });
  });
  const brainReasons = value.brainReasons.map((reason: unknown) => {
    if (!isRecord(reason) || !hasExactKeys(reason, brainReasonKeys)) {
      throw new Error("Invalid Role Brain reason.");
    }
    const text = readText(reason.text, maximumBrainReasonTextLength);
    if (text.trim() === "") throw new Error("Invalid Role Brain reason text.");
    return Object.freeze({
      counts: readCounts(reason.counts),
      itemId: readUuid(reason.itemId),
      text,
    });
  });
  const codes = standardReasons.map((reason) => reason.code);
  const items = brainReasons.map((reason) => reason.itemId);
  // A rejection can cite several reasons, so the reasons of all kinds can total
  // more than the rejections. Each single reason and the custom reasons are cited
  // at most once per rejection, so none can exceed the rejections of its split.
  const withinRejected = (
    counts: Readonly<{ agentBatch: number; oneByOne: number }>,
  ) =>
    counts.agentBatch <= rejected.agentBatch &&
    counts.oneByOne <= rejected.oneByOne;
  if (
    runCount < 1 ||
    new Set(codes).size !== codes.length ||
    new Set(items).size !== items.length ||
    !withinRejected(customCounts) ||
    !standardReasons.every((reason) => withinRejected(reason.counts)) ||
    !brainReasons.every((reason) => withinRejected(reason.counts))
  ) {
    throw new Error("Sourcing feedback counts do not add up.");
  }
  return Object.freeze({
    brainReasons: Object.freeze(brainReasons),
    customCounts,
    decided: Object.freeze({ approved, rejected }),
    packId: readUuid(value.packId),
    runCount,
    standardReasons: Object.freeze(standardReasons),
  });
}

export function createAgentSourcingFeedbackRepository(
  execute: AgentSourcingReadQueryExecutor,
  createError: () => Error = () =>
    new Error("Agent sourcing feedback database unavailable."),
): AgentSourcingFeedbackPort {
  return Object.freeze({
    async loadAgentSourcingFeedback(
      command: AgentSourcingFeedbackCommand,
    ): Promise<AgentSourcingFeedbackOutcome> {
      try {
        if (
          !isActorWellFormed(command) ||
          !canonicalUuidPattern.test(command.conversationId) ||
          !canonicalUuidPattern.test(command.roleId) ||
          (command.runId !== null && !canonicalUuidPattern.test(command.runId))
        ) {
          return Object.freeze({ outcome: "invalid_request" as const });
        }
        const rows =
          await execute`select outcome, feedback_json as "feedbackJson"
          from private.load_agent_sourcing_feedback(
            ${command.actorMemberId}::uuid, ${command.actorAuthUserId}::uuid,
            ${command.conversationId}::uuid, ${command.roleId}::uuid,
            ${command.runId}::uuid)`;
        if (!Array.isArray(rows) || rows.length !== 1) {
          throw new Error("Invalid sourcing feedback result.");
        }
        const row: unknown = rows[0];
        if (
          !isRecord(row) ||
          !hasExactKeys(row, feedbackQueryKeys) ||
          typeof row.outcome !== "string"
        ) {
          throw new Error("Invalid sourcing feedback result shape.");
        }
        if (row.outcome !== "loaded") {
          if (!feedbackRefusals.has(row.outcome) || row.feedbackJson !== null) {
            throw new Error("Invalid sourcing feedback refusal.");
          }
          return Object.freeze({
            outcome: row.outcome as Exclude<
              AgentSourcingFeedbackOutcome["outcome"],
              "loaded"
            >,
          });
        }
        const feedback = readFeedback(row.feedbackJson);
        if (
          command.runId !== null &&
          feedback.packId !== command.runId.toLowerCase()
        ) {
          throw new Error("Sourcing feedback is not the run asked for.");
        }
        return Object.freeze({ feedback, outcome: "loaded" as const });
      } catch {
        throw createError();
      }
    },
  });
}
