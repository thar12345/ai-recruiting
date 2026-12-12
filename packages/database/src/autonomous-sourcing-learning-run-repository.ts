import type {
  AutonomousSourcingLearningBrainContext,
  AutonomousSourcingLearningContext,
  AutonomousSourcingLearningProviderFailureCode,
  AutonomousSourcingPersonaLearningContext,
  AutonomousSourcingLearningRunFailureCode,
  AutonomousSourcingLearningRunWorkerPort,
  BeginAutonomousSourcingLearningAttemptPortResult,
  ClaimAutonomousSourcingLearningRunPortResult,
  CompleteAutonomousSourcingLearningRunCommand,
  CompleteAutonomousSourcingLearningRunPortResult,
  DeadLetterAutonomousSourcingLearningRunPortResult,
  EnqueuedAutonomousSourcingLearningRun,
  FailAutonomousSourcingLearningRunPortResult,
  RecordAutonomousSourcingLearningAttemptCommand,
  RecordAutonomousSourcingLearningAttemptPortResult,
} from "@provena/application";
import {
  autonomousSourcingLearningAttemptsMaximum,
  autonomousSourcingLearningCountKeys,
  autonomousSourcingLearningDismissedLinesMaximum,
  autonomousSourcingLearningExampleKinds,
  autonomousSourcingLearningExamplesCeiling,
  autonomousSourcingLearningLineMaxLength,
  autonomousSourcingLearningLinesCeiling,
  autonomousSourcingLearningRunErrorCodes,
  autonomousSourcingLearningRunTriggerKinds,
  autonomousSourcingLearningTriggerRanges,
  autonomousSourcingLearningOriginKinds,
  autonomousSourcingLearningPromptVersions,
  autonomousSourcingReviewDecisions,
  autonomousSourcingReviewNoteMaxLength,
  autonomousSourcingReviewReasonCodes,
  autonomousSourcingTargetSourceGroups,
  autonomousSourcingVerdicts,
} from "@provena/domain";

import {
  fail,
  normalizeUuidInput,
  readInteger,
  readMember,
  readNonEmptyString,
  readNullableMember,
  readNullableString,
  readRecord,
  readRows,
  readSingleRow,
  readUuid,
  readDate,
  type TriageErrorFactory,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

export type AutonomousSourcingLearningRunQueryExecutor = TriageQueryExecutor;

/*
 * Every result is read with exact keys and closed vocabularies, so a database
 * revision this adapter was not written for is refused instead of half-read.
 * Identifiers are normalized before any query, and nothing here logs or echoes a
 * row, because a Member's note and a learning line are free text that can name
 * people. This package does not import `@provena/contracts`, so the shapes are
 * checked here.
 */

const claimOutcomes = ["claimed", "busy", "stale", "not_found"] as const;
const beginOutcomes = [
  "admitted",
  "not_enabled",
  "role_inactive",
  "role_brain_not_approved",
  "prompt_unavailable",
  "monthly_cap_reached",
  "no_decisions",
  "attempts_exhausted",
  "stale",
  "invalid_request",
  "not_found",
] as const;
const recordOutcomes = [
  "retry",
  "failed",
  "replayed",
  "stale",
  "invalid_request",
  "not_found",
] as const;
const completeOutcomes = [
  "completed",
  "superseded",
  "completion_refused",
  "replayed",
  "stale",
  "invalid_request",
  "not_found",
] as const;
const failOutcomes = [
  "failed",
  "replayed",
  "stale",
  "invalid_request",
  "not_found",
] as const;
const deadLetterOutcomes = [
  "dead_lettered",
  "replayed",
  "busy",
  "not_found",
] as const;
const reasoningEfforts = ["minimal", "low", "medium", "high"] as const;
const recordedOutcomes = [
  "output_invalid",
  "provider_failed",
  "agent_unavailable",
] as const;
const providerFailureCodes = [
  "provider_rate_limited",
  "provider_refused",
  "provider_timeout",
  "provider_unavailable",
  "provider_unknown_failure",
  "provider_incomplete",
] as const satisfies readonly AutonomousSourcingLearningProviderFailureCode[];
const agentUnavailableCodes = [
  "configuration_unavailable",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_permission_denied",
] as const satisfies readonly AutonomousSourcingLearningProviderFailureCode[];
const failureCodes = [
  "not_enabled",
  "role_inactive",
  "role_brain_not_approved",
  "prompt_unavailable",
  "monthly_cap_reached",
  "no_decisions",
  "attempt_interrupted",
] as const satisfies readonly AutonomousSourcingLearningRunFailureCode[];

const maximumBatch = 100;
const maximumItemLength = 1_256;
const maximumItemsPerSection = 20;
// A target company's stored name may be up to 300 code points, which the begin door sends as it is;
// the request builder cuts it to 200 afterwards.
const maximumNameLength = 300;
const maximumDecisions =
  autonomousSourcingLearningTriggerRanges.decisionsMax[1];
const maximumTokenCount = 2_000_000_000;
const maximumCostMicroUsd = 1_000_000_000_000;
const maximumAnswerLines = 50;
const maximumLineCitations = 20;

const enqueueKeys = [
  "runId",
  "outboxEventId",
  "roleId",
  "triggerKind",
] as const;
const claimKeys = [
  "outcome",
  "claimToken",
  "leaseExpiresAt",
  "attemptCount",
] as const;
const beginKeys = [
  "outcome",
  "aiRunId",
  "attemptNumber",
  "promptVersionId",
  "model",
  "promptTemplate",
  "outputSchemaJson",
  "reasoningEffort",
  "contextJson",
  "promptVersionNumber",
] as const;
const contextKeys = [
  "roleBrain",
  "lines",
  "dismissedLines",
  "decisions",
  "limits",
] as const;
// The persona-aware begin door adds the personas that found the decisions' people and, on each
// decision, the persona, its label, the scope of its search and the inferred must-have count.
const personaContextKeys = [...contextKeys, "personas"] as const;
const personaKeys = ["number", "label", "active"] as const;
const personaDecisionKeys = [
  "number",
  "decision",
  "judgeVerdict",
  "kind",
  "quickPicks",
  "note",
  "targetCompany",
  "persona",
  "personaLabel",
  "source",
  "inferredMustHaves",
] as const;
const searchScopes = ["company", "market"] as const;
const maximumPersonas = 99;
const maximumPersonaLabelLength = 80;
const maximumInferredMustHaves = 100;
const roleBrainKeys = [
  "antiPatterns",
  "locationRule",
  "mustHaves",
  "niceToHaves",
  "seniority",
  "targetBackgrounds",
] as const;
const lineKeys = ["number", "origin", "text"] as const;
const decisionKeys = [
  "number",
  "decision",
  "judgeVerdict",
  "kind",
  "quickPicks",
  "note",
  "targetCompany",
] as const;
const targetCompanyKeys = ["name", "group"] as const;
const limitsKeys = ["lines", "examples", "humanLines"] as const;
const recordKeys = ["outcome", "errorCode"] as const;
const completeKeys = [
  "outcome",
  "versionId",
  "humanLinesKept",
  "linesWritten",
  "examplesWritten",
  "droppedNamedPerson",
] as const;
const deadLetterKeys = ["outcome", "retryAt"] as const;

function readTexts(value: unknown): readonly string[] {
  if (!Array.isArray(value) || value.length > maximumItemsPerSection) fail();
  return Object.freeze(
    value.map((item: unknown) => {
      const text = readNonEmptyString(item);
      if (Array.from(text).length > maximumItemLength) fail();
      return text;
    }),
  );
}

function readBrain(value: unknown): AutonomousSourcingLearningBrainContext {
  const brain = readRecord(value, roleBrainKeys);
  return Object.freeze({
    antiPatterns: readTexts(brain.antiPatterns),
    locationRule: readTexts(brain.locationRule),
    mustHaves: readTexts(brain.mustHaves),
    niceToHaves: readTexts(brain.niceToHaves),
    seniority: readTexts(brain.seniority),
    targetBackgrounds: readTexts(brain.targetBackgrounds),
  });
}

function readLine(text: unknown, maximum: number): string {
  const line = readNonEmptyString(text);
  if (Array.from(line).length > maximum) fail();
  return line;
}

/** The personas the begin door lists: numbered from 1 and never repeated, each with a label, or none, and a flag. */
function readPersonas(value: unknown): readonly Readonly<{
  active: boolean;
  label: string | null;
  number: number;
}>[] {
  if (!Array.isArray(value) || value.length > maximumPersonas) fail();
  const seen = new Set<number>();
  return value.map((entry: unknown) => {
    const persona = readRecord(entry, personaKeys);
    const number = readInteger(persona.number, 1, maximumPersonas);
    if (seen.has(number) || typeof persona.active !== "boolean") fail();
    seen.add(number);
    const label = readNullableString(persona.label);
    if (
      label !== null &&
      (label.trim() === "" ||
        Array.from(label).length > maximumPersonaLabelLength)
    ) {
      fail();
    }
    return Object.freeze({ active: persona.active, label, number });
  });
}

/** What the begin door says about the persona that found one decision's person. */
function readFacts(
  decision: Readonly<Record<string, unknown>>,
  personaNumbers: ReadonlySet<number>,
) {
  const found =
    decision.persona === null
      ? null
      : readInteger(decision.persona, 1, maximumPersonas);
  const label = readNullableString(decision.personaLabel);
  const source = readNullableMember(decision.source, searchScopes);
  if (found === null) {
    if (label !== null || source !== null) fail();
  } else if (
    !personaNumbers.has(found) ||
    label === null ||
    label.trim() === "" ||
    Array.from(label).length > maximumPersonaLabelLength
  ) {
    fail();
  }
  return {
    inferredMustHaves:
      decision.inferredMustHaves === null
        ? null
        : readInteger(decision.inferredMustHaves, 0, maximumInferredMustHaves),
    persona: found,
    personaLabel: label,
    source,
  };
}

/**
 * The context the learning agent is given, read with exact keys and the limits of the learnings tables.
 * The learning replay's begin door builds the same document, so it is read by this function too.
 */
export function readAutonomousSourcingLearningContext(
  value: unknown,
): AutonomousSourcingLearningContext {
  return readContext(value, false);
}

/**
 * The persona-aware context: the first one's keys and the personas and the four facts of each decision
 * the persona-aware begin door adds. A decision names a persona that is among the personas listed, and
 * a decision no persona found has no label and no scope, so a door that drifted is refused.
 */
export function readAutonomousSourcingPersonaLearningContext(
  value: unknown,
): AutonomousSourcingPersonaLearningContext {
  return readContext(value, true);
}

function readContext(
  value: unknown,
  persona: false,
): AutonomousSourcingLearningContext;
function readContext(
  value: unknown,
  persona: true,
): AutonomousSourcingPersonaLearningContext;
function readContext(
  value: unknown,
  persona: boolean,
):
  AutonomousSourcingLearningContext | AutonomousSourcingPersonaLearningContext {
  const record = readRecord(value, persona ? personaContextKeys : contextKeys);
  if (
    !Array.isArray(record.lines) ||
    record.lines.length > autonomousSourcingLearningLinesCeiling ||
    !Array.isArray(record.dismissedLines) ||
    record.dismissedLines.length >
      autonomousSourcingLearningDismissedLinesMaximum ||
    !Array.isArray(record.decisions) ||
    record.decisions.length > maximumDecisions
  ) {
    fail();
  }
  const limits = readRecord(record.limits, limitsKeys);
  const personas = persona ? readPersonas(record.personas) : [];
  const personaNumbers = new Set(personas.map((entry) => entry.number));
  const numbers = new Set<number>();
  const decisions = record.decisions.map((entry: unknown) => {
    const decision = readRecord(
      entry,
      persona ? personaDecisionKeys : decisionKeys,
    );
    const number = readInteger(decision.number, 1, maximumDecisions);
    if (numbers.has(number)) fail();
    numbers.add(number);
    const picks = decision.quickPicks;
    if (
      !Array.isArray(picks) ||
      picks.length > autonomousSourcingReviewReasonCodes.length
    ) {
      fail();
    }
    const note = readNullableString(decision.note);
    if (
      note !== null &&
      (note.trim() === "" ||
        Array.from(note).length > autonomousSourcingReviewNoteMaxLength)
    ) {
      fail();
    }
    const company =
      decision.targetCompany === null
        ? null
        : readRecord(decision.targetCompany, targetCompanyKeys);
    const found = persona ? readFacts(decision, personaNumbers) : {};
    return Object.freeze({
      ...found,
      decision: readMember(
        decision.decision,
        autonomousSourcingReviewDecisions,
      ),
      judgeVerdict: readNullableMember(
        decision.judgeVerdict,
        autonomousSourcingVerdicts,
      ),
      kind: readMember(decision.kind, autonomousSourcingLearningExampleKinds),
      note,
      number,
      quickPicks: Object.freeze(
        picks.map((pick: unknown) =>
          readMember(pick, autonomousSourcingReviewReasonCodes),
        ),
      ),
      targetCompany:
        company === null
          ? null
          : Object.freeze({
              group: readMember(
                company.group,
                autonomousSourcingTargetSourceGroups,
              ),
              name: readLine(company.name, maximumNameLength),
            }),
    });
  });
  const lineNumbers = new Set<number>();
  const lines = record.lines.map((entry: unknown) => {
    const line = readRecord(entry, lineKeys);
    const number = readInteger(
      line.number,
      1,
      autonomousSourcingLearningLinesCeiling,
    );
    if (lineNumbers.has(number)) fail();
    lineNumbers.add(number);
    return Object.freeze({
      number,
      origin: readMember(line.origin, autonomousSourcingLearningOriginKinds),
      text: readLine(line.text, autonomousSourcingLearningLineMaxLength),
    });
  });
  const maximumLines = readInteger(
    limits.lines,
    1,
    autonomousSourcingLearningLinesCeiling,
  );
  const humanLines = readInteger(
    limits.humanLines,
    0,
    autonomousSourcingLearningLinesCeiling,
  );
  if (humanLines > lines.length) fail();
  return Object.freeze({
    ...(persona ? { personas: Object.freeze(personas) } : {}),
    decisions: Object.freeze(decisions),
    dismissedLines: Object.freeze(
      record.dismissedLines.map((line: unknown) =>
        readLine(line, autonomousSourcingLearningLineMaxLength),
      ),
    ),
    limits: Object.freeze({
      examples: readInteger(
        limits.examples,
        0,
        autonomousSourcingLearningExamplesCeiling,
      ),
      humanLines,
      lines: maximumLines,
    }),
    lines: Object.freeze(lines),
    roleBrain: readBrain(record.roleBrain),
  });
}

function readEnqueued(
  value: unknown,
): readonly EnqueuedAutonomousSourcingLearningRun[] {
  const rows = readRows(value, enqueueKeys);
  if (rows.length > maximumBatch) fail();
  const seen = new Set<string>();
  return Object.freeze(
    rows.map((row) => {
      const runId = readUuid(row.runId);
      if (seen.has(runId)) fail();
      seen.add(runId);
      return Object.freeze({
        outboxEventId: readUuid(row.outboxEventId),
        roleId: readUuid(row.roleId),
        runId,
        triggerKind: readMember(
          row.triggerKind,
          autonomousSourcingLearningRunTriggerKinds,
        ),
      });
    }),
  );
}

function readClaim(
  value: unknown,
): ClaimAutonomousSourcingLearningRunPortResult {
  const row = readSingleRow(value, claimKeys);
  const outcome = readMember(row.outcome, claimOutcomes);
  if (outcome === "claimed") {
    return Object.freeze({
      attemptCount: readInteger(
        row.attemptCount,
        0,
        autonomousSourcingLearningAttemptsMaximum,
      ),
      claimToken: readUuid(row.claimToken),
      leaseExpiresAt: readDate(row.leaseExpiresAt).toISOString(),
      outcome,
    });
  }
  if (row.claimToken !== null) fail();
  if (outcome === "busy") {
    // The attempts made so far are read and bounded, though a busy claim has
    // nothing to do with them.
    readInteger(row.attemptCount, 0, autonomousSourcingLearningAttemptsMaximum);
    return Object.freeze({
      outcome,
      retryAt: readDate(row.leaseExpiresAt).toISOString(),
    });
  }
  if (row.leaseExpiresAt !== null || row.attemptCount !== null) fail();
  return Object.freeze({ outcome });
}

function readPromptVersion(value: unknown): 1 | 2 {
  const version = readInteger(value, 1, 99);
  const known: readonly number[] = autonomousSourcingLearningPromptVersions;
  if (!known.includes(version)) fail();
  return version as 1 | 2;
}

function readBegin(
  value: unknown,
): BeginAutonomousSourcingLearningAttemptPortResult {
  const row = readSingleRow(value, beginKeys);
  const outcome = readMember(row.outcome, beginOutcomes);
  if (outcome !== "admitted") {
    for (const key of beginKeys) {
      if (key !== "outcome" && row[key] !== null) fail();
    }
    return Object.freeze({ outcome });
  }
  const schema = row.outputSchemaJson;
  if (typeof schema !== "object" || schema === null || Array.isArray(schema)) {
    fail();
  }
  return Object.freeze({
    aiRunId: readUuid(row.aiRunId),
    attemptNumber: readInteger(
      row.attemptNumber,
      1,
      autonomousSourcingLearningAttemptsMaximum,
    ),
    context: readAutonomousSourcingPersonaLearningContext(row.contextJson),
    outcome,
    prompt: Object.freeze({
      jsonSchema: schema,
      model: readNonEmptyString(row.model),
      promptTemplate: readNonEmptyString(row.promptTemplate),
      reasoningEffort: readNullableMember(
        row.reasoningEffort,
        reasoningEfforts,
      ),
    }),
    promptVersionId: readUuid(row.promptVersionId),
    // A version the domain does not know is refused here, so the worker never builds an input for it.
    promptVersionNumber: readPromptVersion(row.promptVersionNumber),
  });
}

function readRecordResult(
  value: unknown,
): RecordAutonomousSourcingLearningAttemptPortResult {
  const row = readSingleRow(value, recordKeys);
  const outcome = readMember(row.outcome, recordOutcomes);
  if (outcome === "failed") {
    return Object.freeze({
      errorCode: readMember(
        row.errorCode,
        autonomousSourcingLearningRunErrorCodes,
      ),
      outcome,
    });
  }
  if (row.errorCode !== null) fail();
  return Object.freeze({ outcome });
}

function readComplete(
  value: unknown,
): CompleteAutonomousSourcingLearningRunPortResult {
  const row = readSingleRow(value, completeKeys);
  const outcome = readMember(row.outcome, completeOutcomes);
  if (outcome === "completed") {
    return Object.freeze({
      droppedNamedPerson: readInteger(
        row.droppedNamedPerson,
        0,
        maximumAnswerLines,
      ),
      examplesWritten: readInteger(
        row.examplesWritten,
        0,
        autonomousSourcingLearningExamplesCeiling,
      ),
      humanLinesKept: readInteger(
        row.humanLinesKept,
        0,
        autonomousSourcingLearningLinesCeiling,
      ),
      linesWritten: readInteger(
        row.linesWritten,
        0,
        autonomousSourcingLearningLinesCeiling,
      ),
      outcome,
      versionId: readUuid(row.versionId),
    });
  }
  // A replay names the version the first call wrote, or none when the first call
  // wrote none.
  if (outcome === "replayed" && row.versionId !== null) readUuid(row.versionId);
  else if (row.versionId !== null) fail();
  if (
    row.humanLinesKept !== null ||
    row.linesWritten !== null ||
    row.examplesWritten !== null ||
    row.droppedNamedPerson !== null
  ) {
    fail();
  }
  return Object.freeze({ outcome });
}

function readFail(value: unknown): FailAutonomousSourcingLearningRunPortResult {
  const row = readSingleRow(value, ["outcome"]);
  return Object.freeze({ outcome: readMember(row.outcome, failOutcomes) });
}

function readDeadLetter(
  value: unknown,
): DeadLetterAutonomousSourcingLearningRunPortResult {
  const row = readSingleRow(value, deadLetterKeys);
  const outcome = readMember(row.outcome, deadLetterOutcomes);
  if (outcome === "busy") {
    return Object.freeze({
      outcome,
      retryAt: readDate(row.retryAt).toISOString(),
    });
  }
  if (row.retryAt !== null) fail();
  return Object.freeze({ outcome });
}

function requireUuid(value: string): string {
  const normalized = normalizeUuidInput(value);
  if (normalized === null) throw new Error();
  return normalized;
}

function requireMember<T extends string>(
  value: unknown,
  allowed: readonly T[],
): T {
  if (
    typeof value !== "string" ||
    !(allowed as readonly string[]).includes(value)
  ) {
    throw new Error();
  }
  return value as T;
}

function requireCount(value: number, maximum: number): number {
  if (!Number.isSafeInteger(value) || value < 0 || value > maximum) {
    throw new Error();
  }
  return value;
}

function costOperands(
  cost: RecordAutonomousSourcingLearningAttemptCommand["cost"],
) {
  const status = requireMember(cost.status, [
    "calculated",
    "unpriced",
    "unknown",
  ] as const);
  return {
    costMicroUsd:
      cost.status === "calculated"
        ? requireCount(cost.costMicroUsd, maximumCostMicroUsd)
        : null,
    costStatus: status,
  };
}

/** The operands of one record, checked before anything is sent. */
function recordOperands(
  command: RecordAutonomousSourcingLearningAttemptCommand,
) {
  const outcome = requireMember(command.outcome, recordedOutcomes);
  const errorCode =
    command.errorCode === null
      ? null
      : requireMember(command.errorCode, [
          ...providerFailureCodes,
          ...agentUnavailableCodes,
        ] as const);
  // A code goes with a provider failure or an agent that is not available, and an
  // agent that is not available gives one of four, so the door never has to guess
  // which one a caller meant.
  if (
    (errorCode !== null) !==
    (outcome === "provider_failed" || outcome === "agent_unavailable")
  ) {
    throw new Error();
  }
  if (
    outcome === "agent_unavailable" &&
    !(agentUnavailableCodes as readonly string[]).includes(errorCode ?? "")
  ) {
    throw new Error();
  }
  if (
    outcome === "provider_failed" &&
    !(providerFailureCodes as readonly string[]).includes(errorCode ?? "")
  ) {
    throw new Error();
  }
  return {
    aiRunId: requireUuid(command.aiRunId),
    ...costOperands(command.cost),
    errorCode,
    inputTokenCount: requireCount(command.inputTokenCount, maximumTokenCount),
    outcome,
    outputTokenCount: requireCount(command.outputTokenCount, maximumTokenCount),
    runId: requireUuid(command.runId),
  };
}

/** A persona number as the begin door numbers them: a whole number from 1 to 99. */
function personaNumber(value: number): number {
  if (!Number.isSafeInteger(value) || value < 1 || value > maximumPersonas) {
    throw new Error();
  }
  return value;
}

/** The operands of one completion, checked before anything is sent. */
function completeOperands(
  command: CompleteAutonomousSourcingLearningRunCommand,
) {
  if (command.answer.lines.length > maximumAnswerLines) {
    throw new Error();
  }
  const number = (value: number) => {
    if (!Number.isSafeInteger(value) || value < 1 || value > 999) {
      throw new Error();
    }
    return value;
  };
  const answer = {
    lines: command.answer.lines.map((line) => {
      if (
        line.decisions.length > maximumLineCitations ||
        typeof line.text !== "string"
      ) {
        throw new Error();
      }
      return {
        basedOnLine:
          line.basedOnLine === null
            ? null
            : requireCount(
                line.basedOnLine,
                autonomousSourcingLearningLinesCeiling,
              ),
        decisions: line.decisions.map(number),
        persona: line.persona === null ? null : personaNumber(line.persona),
        text: line.text,
      };
    }),
  };
  // The keys are the domain's, in code-point order, so the door reads exactly what the application counted.
  const counts = Object.fromEntries(
    autonomousSourcingLearningCountKeys.map((key) => [
      key,
      requireCount(command.counts[key], 100_000),
    ]),
  );
  return {
    aiRunId: requireUuid(command.aiRunId),
    answerJson: JSON.stringify(answer),
    claimToken: requireUuid(command.claimToken),
    ...costOperands(command.cost),
    countsJson: JSON.stringify(counts),
    inputTokenCount: requireCount(command.inputTokenCount, maximumTokenCount),
    outputTokenCount: requireCount(command.outputTokenCount, maximumTokenCount),
    runId: requireUuid(command.runId),
  };
}

/**
 * The worker doors of a learning run: the cron's enqueue, claim, begin an
 * attempt, record an attempt that gave no answer, complete, fail and dead-letter.
 * The doors write a run's version only after checking the answer against the run
 * itself, and nothing here sends a decision, a note or a line anywhere but to a
 * door.
 */
export function createAutonomousSourcingLearningRunWorkerRepository(
  execute: AutonomousSourcingLearningRunQueryExecutor,
  createError: TriageErrorFactory,
): AutonomousSourcingLearningRunWorkerPort {
  const run = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  };

  return Object.freeze({
    beginAutonomousSourcingLearningAttempt: (
      command: Readonly<{ runId: string; claimToken: string }>,
    ) =>
      run(async () => {
        const runId = requireUuid(command.runId);
        const claimToken = requireUuid(command.claimToken);
        const rows = await execute`
          select begun.outcome, begun.ai_run_id as "aiRunId",
            begun.attempt_number as "attemptNumber",
            begun.prompt_version_id as "promptVersionId", begun.model,
            begun.prompt_template as "promptTemplate",
            begun.output_schema_json as "outputSchemaJson",
            begun.reasoning_effort as "reasoningEffort",
            begun.context_json as "contextJson",
            begun.prompt_version_number as "promptVersionNumber"
          from private.begin_autonomous_sourcing_learning_attempt_v4(
            ${runId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid) as begun
        `;
        return readBegin(rows);
      }),
    claimAutonomousSourcingLearningRun: (runId: string) =>
      run(async () => {
        const id = requireUuid(runId);
        const rows = await execute`
          select claimed.outcome, claimed.claim_token as "claimToken",
            claimed.lease_expires_at as "leaseExpiresAt",
            claimed.attempt_count as "attemptCount"
          from private.claim_autonomous_sourcing_learning_run(
            ${id}::pg_catalog.uuid) as claimed
        `;
        return readClaim(rows);
      }),
    completeAutonomousSourcingLearningRun: (
      command: CompleteAutonomousSourcingLearningRunCommand,
    ) =>
      run(async () => {
        const operands = completeOperands(command);
        const rows = await execute`
          select completed.outcome, completed.version_id as "versionId",
            completed.human_lines_kept as "humanLinesKept",
            completed.lines_written as "linesWritten",
            completed.examples_written as "examplesWritten",
            completed.dropped_named_person as "droppedNamedPerson"
          from private.complete_autonomous_sourcing_learning_run_v2(
            ${operands.runId}::pg_catalog.uuid,
            ${operands.claimToken}::pg_catalog.uuid,
            ${operands.aiRunId}::pg_catalog.uuid,
            ${operands.answerJson}::pg_catalog.jsonb,
            ${operands.countsJson}::pg_catalog.jsonb,
            ${operands.inputTokenCount}::pg_catalog.int4,
            ${operands.outputTokenCount}::pg_catalog.int4,
            ${operands.costMicroUsd}::pg_catalog.int8,
            ${operands.costStatus}::pg_catalog.text) as completed
        `;
        return readComplete(rows);
      }),
    deadLetterAutonomousSourcingLearningRun: (runId: string) =>
      run(async () => {
        const id = requireUuid(runId);
        const rows = await execute`
          select dead_lettered.outcome, dead_lettered.retry_at as "retryAt"
          from private.dead_letter_autonomous_sourcing_learning_run(
            ${id}::pg_catalog.uuid) as dead_lettered
        `;
        return readDeadLetter(rows);
      }),
    enqueueDueAutonomousSourcingLearningRuns: (
      command: Readonly<{ batchSize: number; correlationId: string }>,
    ) =>
      run(async () => {
        const batchSize = requireCount(command.batchSize, maximumBatch);
        if (batchSize < 1) throw new Error();
        const correlationId = requireUuid(command.correlationId);
        const rows = await execute`
          select queued.run_id as "runId",
            queued.outbox_event_id as "outboxEventId",
            queued.role_id as "roleId",
            queued.trigger_kind as "triggerKind"
          from private.enqueue_due_autonomous_sourcing_learning_runs(
            ${batchSize}::pg_catalog.int4,
            ${correlationId}::pg_catalog.uuid) as queued
        `;
        return readEnqueued(rows);
      }),
    failAutonomousSourcingLearningRun: (
      command: Readonly<{
        runId: string;
        claimToken: string;
        errorCode: AutonomousSourcingLearningRunFailureCode;
      }>,
    ) =>
      run(async () => {
        const runId = requireUuid(command.runId);
        const claimToken = requireUuid(command.claimToken);
        const errorCode = requireMember(command.errorCode, failureCodes);
        const rows = await execute`
          select failed.outcome
          from private.fail_autonomous_sourcing_learning_run(
            ${runId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${errorCode}::pg_catalog.text) as failed
        `;
        return readFail(rows);
      }),
    recordAutonomousSourcingLearningAttempt: (
      command: RecordAutonomousSourcingLearningAttemptCommand,
    ) =>
      run(async () => {
        const operands = recordOperands(command);
        const rows = await execute`
          select recorded.outcome, recorded.error_code as "errorCode"
          from private.record_autonomous_sourcing_learning_attempt(
            ${operands.runId}::pg_catalog.uuid,
            ${operands.aiRunId}::pg_catalog.uuid,
            ${operands.outcome}::pg_catalog.text,
            ${operands.errorCode}::pg_catalog.text,
            ${operands.inputTokenCount}::pg_catalog.int4,
            ${operands.outputTokenCount}::pg_catalog.int4,
            ${operands.costMicroUsd}::pg_catalog.int8,
            ${operands.costStatus}::pg_catalog.text) as recorded
        `;
        return readRecordResult(rows);
      }),
  });
}
