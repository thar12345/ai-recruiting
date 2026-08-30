import type {
  CandidatePipelinePort,
  CandidateTransitionPortResult,
  RecordedCandidateTransition,
  TransitionCandidateCommand,
} from "@provena/application";
import {
  candidatePipelineStates,
  type CandidatePipelineState,
  type CandidateActorKind,
  type CandidateTransitionActor,
} from "@provena/domain";

export type CandidatePipelineQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type CandidatePipelineErrorFactory = () => Error;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const uuidInputPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const maximumSourceTypeLength = 100;
const transitionResultKeys = Object.freeze([
  "candidacyId",
  "fromState",
  "lockVersion",
  "occurredAt",
  "outcome",
  "sequenceNumber",
  "stateEventId",
  "toState",
] as const);
const pipelineStates: ReadonlySet<string> = new Set(candidatePipelineStates);

type ResolvedActor = Readonly<{
  externalActorId: string | null;
  kind: CandidateActorKind;
  memberId: string | null;
  personId: string | null;
  providerConnectionId: string | null;
}>;

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(
  value: Readonly<Record<string, unknown>>,
  expected: readonly string[],
): boolean {
  const actual = Object.keys(value).sort();
  const sortedExpected = [...expected].sort();
  return (
    actual.length === sortedExpected.length &&
    actual.every((key, index) => key === sortedExpected[index])
  );
}

function isCanonicalUuid(value: unknown): value is string {
  return typeof value === "string" && canonicalUuidPattern.test(value);
}

function normalizeUuidInput(value: unknown): string | null {
  return typeof value === "string" && uuidInputPattern.test(value)
    ? value.toLowerCase()
    : null;
}

function isPipelineState(value: unknown): value is CandidatePipelineState {
  return typeof value === "string" && pipelineStates.has(value);
}

/**
 * Spread the actor union into the mutually exclusive columns the event log
 * check constraint expects, so an impossible actor cannot be sent at all.
 */
function resolveActor(actor: CandidateTransitionActor): ResolvedActor | null {
  const empty = {
    externalActorId: null,
    memberId: null,
    personId: null,
    providerConnectionId: null,
  } as const;

  switch (actor.kind) {
    case "member": {
      const memberId = normalizeUuidInput(actor.memberId);
      return memberId === null
        ? null
        : Object.freeze({ ...empty, kind: "member", memberId });
    }
    case "person": {
      const personId = normalizeUuidInput(actor.personId);
      return personId === null
        ? null
        : Object.freeze({ ...empty, kind: "person", personId });
    }
    case "external_user": {
      const externalActorId = normalizeUuidInput(actor.externalActorId);
      return externalActorId === null
        ? null
        : Object.freeze({ ...empty, externalActorId, kind: "external_user" });
    }
    case "provider": {
      const providerConnectionId = normalizeUuidInput(
        actor.providerConnectionId,
      );
      return providerConnectionId === null
        ? null
        : Object.freeze({ ...empty, kind: "provider", providerConnectionId });
    }
    case "system":
      return Object.freeze({ ...empty, kind: "system" });
  }
}

function toBigInt(value: unknown): bigint | null {
  if (typeof value === "bigint") return value;
  if (typeof value === "number" && Number.isSafeInteger(value)) {
    return BigInt(value);
  }
  return null;
}

function mapTransition(
  row: Readonly<Record<string, unknown>>,
  command: TransitionCandidateCommand,
): RecordedCandidateTransition {
  const lockVersion = toBigInt(row.lockVersion);
  const sequenceNumber = toBigInt(row.sequenceNumber);

  if (
    !isCanonicalUuid(row.candidacyId) ||
    row.candidacyId !== command.candidacyId.toLowerCase() ||
    !isCanonicalUuid(row.stateEventId) ||
    !isPipelineState(row.toState) ||
    row.toState !== command.to ||
    (row.fromState !== null && !isPipelineState(row.fromState)) ||
    !(row.occurredAt instanceof Date) ||
    Number.isNaN(row.occurredAt.getTime()) ||
    lockVersion === null ||
    lockVersion < BigInt(0) ||
    sequenceNumber === null ||
    sequenceNumber < BigInt(1)
  ) {
    throw new Error("Invalid candidate transition result.");
  }

  return Object.freeze({
    candidacyId: row.candidacyId,
    from: row.fromState,
    lockVersion,
    occurredAt: row.occurredAt,
    sequenceNumber,
    stateEventId: row.stateEventId,
    to: row.toState,
  });
}

function mapTransitionResult(
  rows: unknown,
  command: TransitionCandidateCommand,
): CandidateTransitionPortResult {
  if (
    !Array.isArray(rows) ||
    rows.length !== 1 ||
    !isRecord(rows[0]) ||
    !hasExactKeys(rows[0], transitionResultKeys)
  ) {
    throw new Error("Invalid candidate transition result.");
  }

  const row = rows[0];
  switch (row.outcome) {
    case "transitioned":
    case "already_applied":
      return Object.freeze({
        outcome: row.outcome,
        transition: mapTransition(row, command),
      });
    case "conflict":
    case "illegal_transition":
    case "not_found":
    case "reason_required":
    case "source_conflict":
    case "source_required":
      return Object.freeze({ outcome: row.outcome });
    default:
      throw new Error("Invalid candidate transition result.");
  }
}

/**
 * Adapt the single guarded database door to the application port. The function
 * is the authority on legality; this adapter only refuses to send a command it
 * cannot describe, and refuses to believe a result it cannot verify.
 */
export function createCandidatePipelineRepository(
  execute: CandidatePipelineQueryExecutor,
  createError: CandidatePipelineErrorFactory,
): CandidatePipelinePort {
  return Object.freeze({
    recordTransition: async (command) => {
      try {
        const candidacyId = normalizeUuidInput(command.candidacyId);
        const actor = resolveActor(command.actor);
        const sourceType = command.sourceType.trim();
        const sourceId =
          command.sourceId === null
            ? null
            : normalizeUuidInput(command.sourceId);
        const correlationId =
          command.correlationId === null
            ? null
            : normalizeUuidInput(command.correlationId);
        const causationId =
          command.causationId === null
            ? null
            : normalizeUuidInput(command.causationId);

        if (
          candidacyId === null ||
          actor === null ||
          sourceType === "" ||
          sourceType.length > maximumSourceTypeLength ||
          (command.sourceId !== null && sourceId === null) ||
          (command.correlationId !== null && correlationId === null) ||
          (command.causationId !== null && causationId === null) ||
          !isPipelineState(command.to) ||
          (command.expectedLockVersion !== null &&
            (typeof command.expectedLockVersion !== "bigint" ||
              command.expectedLockVersion < BigInt(0))) ||
          (command.occurredAt !== null &&
            (!(command.occurredAt instanceof Date) ||
              Number.isNaN(command.occurredAt.getTime())))
        ) {
          throw new Error("Invalid candidate transition command.");
        }

        const rows = await execute`
          select
            result.outcome,
            result.candidacy_id as "candidacyId",
            result.state_event_id as "stateEventId",
            result.from_state as "fromState",
            result.to_state as "toState",
            result.sequence_number as "sequenceNumber",
            result.lock_version as "lockVersion",
            result.occurred_at as "occurredAt"
          from private.transition_candidate(
            ${candidacyId}::pg_catalog.uuid,
            ${command.to}::app.candidate_pipeline_state,
            ${actor.kind}::app.actor_kind,
            ${actor.memberId}::pg_catalog.uuid,
            ${actor.personId}::pg_catalog.uuid,
            ${actor.externalActorId}::pg_catalog.uuid,
            ${actor.providerConnectionId}::pg_catalog.uuid,
            ${sourceType}::pg_catalog.text,
            ${sourceId}::pg_catalog.uuid,
            ${command.reason}::pg_catalog.text,
            ${command.expectedLockVersion}::pg_catalog.int8,
            ${command.occurredAt}::pg_catalog.timestamptz,
            ${correlationId}::pg_catalog.uuid,
            ${causationId}::pg_catalog.uuid,
            ${null}::pg_catalog.jsonb
          ) as result
        `;

        return mapTransitionResult(rows, command);
      } catch {
        throw createError();
      }
    },
  } satisfies CandidatePipelinePort);
}
