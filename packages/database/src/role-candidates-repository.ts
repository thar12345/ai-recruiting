import {
  decodeCandidateReviewProfile,
  roleCandidateFoundBySources,
  roleCandidateHistoryActorKinds,
  roleCandidatesMaximumPageSize,
  type LoadRoleCandidateDetailCommand,
  type LoadRoleCandidateDetailOutcome,
  type LoadRoleCandidatesCommand,
  type LoadRoleCandidatesOutcome,
  type RoleCandidateDetail,
  type RoleCandidateFoundBy,
  type RoleCandidateFoundBySource,
  type RoleCandidateHistoryActorKind,
  type RoleCandidateHistoryEvent,
  type RoleCandidateRow,
  type RoleCandidatesPort,
  type RoleCandidatesSummary,
  type SourcingReviewFacetsProfile,
} from "@provena/application";
import {
  candidatePipelineStates,
  isCandidacyOrigin,
  replayCandidateHistory,
  type CandidacyOrigin,
  type CandidatePipelineState,
} from "@provena/domain";

/**
 * Adapts `private.load_role_candidates_v3` and
 * `private.load_role_candidate_detail_v3` to the application port. They return
 * the v2 keys plus `origin`; the v2 doors stay for web builds that predate it.
 * For the page read, the first row is the summary and the rest are one page of
 * candidacies. Every key and value is checked, and
 * the counts must agree with each other and with the page, so a database
 * revision this adapter was not written for is refused rather than half-read.
 */
export type RoleCandidatesQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const lockVersionPattern = /^(0|[1-9]\d*)$/u;
const maximumLockVersion = BigInt("9223372036854775807");
const scorePattern = /^(?:100\.0000|\d{1,2}\.\d{4})$/u;

const pipelineStates: ReadonlySet<string> = new Set(candidatePipelineStates);
const refusals: ReadonlySet<string> = new Set([
  "actor_forbidden",
  "invalid_request",
  "role_not_found",
]);

const detailRefusals: ReadonlySet<string> = new Set([
  "actor_forbidden",
  "invalid_request",
  "not_found",
  "role_not_found",
]);
const foundBySources: ReadonlySet<string> = new Set(
  roleCandidateFoundBySources,
);
const historyActorKinds: ReadonlySet<string> = new Set(
  roleCandidateHistoryActorKinds,
);

const resultKeys = ["outcome", "rowJson", "summaryJson"] as const;
const detailResultKeys = ["detailJson", "outcome"] as const;
const summaryKeys = [
  "filteredTotal",
  "limit",
  "offset",
  "pageCount",
  "roleId",
  "stateCounts",
  "total",
] as const;
const rowKeys = [
  "candidacyId",
  "currentCompanyName",
  "currentState",
  "currentTitle",
  "foundByRunSource",
  "foundByStrategyId",
  "foundByThreadNumber",
  "foundByThreadTitle",
  "fullName",
  "linkedinOnly",
  "lockVersion",
  "origin",
  "personId",
  "score",
  "stateSince",
  "tier",
] as const;

const detailKeys = [
  "candidacyId",
  "currentCompanyName",
  "currentState",
  "currentTitle",
  "foundByRunSource",
  "foundByStrategyId",
  "foundByThreadNumber",
  "foundByThreadTitle",
  "fullName",
  "headline",
  "history",
  "linkedinOnly",
  "origin",
  "profile",
  "score",
  "stateSince",
  "tier",
] as const;
const historyEventKeys = [
  "actorDisplayName",
  "actorKind",
  "fromState",
  "occurredAt",
  "sequenceNumber",
  "toState",
] as const;
const profileKeys = ["profile", "profileSchemaVersion"] as const;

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

function isUuid(value: unknown): value is string {
  return typeof value === "string" && canonicalUuidPattern.test(value);
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isState(value: unknown): value is CandidatePipelineState {
  return typeof value === "string" && pipelineStates.has(value);
}

function readUuid(value: unknown): string {
  if (!isUuid(value)) throw new Error("Invalid role candidate identifier.");
  return value;
}

function readText(value: unknown): string {
  if (typeof value !== "string" || value === "") {
    throw new Error("Invalid role candidate text.");
  }
  return value;
}

function readOptionalText(value: unknown): string | null {
  return value === null ? null : readText(value);
}

function readInstant(value: unknown): Date {
  const parsed =
    value instanceof Date
      ? value
      : typeof value === "string"
        ? new Date(value)
        : null;
  if (parsed === null || Number.isNaN(parsed.getTime())) {
    throw new Error("Invalid role candidate time.");
  }
  return parsed;
}

function readTier(value: unknown): RoleCandidateRow["tier"] {
  if (value === null || value === 1 || value === 2 || value === 3) return value;
  throw new Error("Invalid role candidate tier.");
}

function readScore(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || !scorePattern.test(value)) {
    throw new Error("Invalid role candidate score.");
  }
  return value;
}

function readLockVersion(value: unknown): string {
  if (
    typeof value !== "string" ||
    !lockVersionPattern.test(value) ||
    BigInt(value) > maximumLockVersion
  ) {
    throw new Error("Invalid role candidate version.");
  }
  return value;
}

/** An origin this build does not know is refused, so a later origin needs a new door. */
function readOrigin(value: unknown): CandidacyOrigin {
  if (!isCandidacyOrigin(value)) {
    throw new Error("Invalid role candidate origin.");
  }
  return value;
}

/** The four found-by keys are all null or all present; a mix is refused. */
function readFoundBy(
  value: Record<string, unknown>,
): RoleCandidateFoundBy | null {
  const { foundByRunSource, foundByStrategyId, foundByThreadNumber } = value;
  const foundByThreadTitle = value.foundByThreadTitle;
  if (
    foundByRunSource === null &&
    foundByStrategyId === null &&
    foundByThreadNumber === null &&
    foundByThreadTitle === null
  ) {
    return null;
  }
  if (
    typeof foundByRunSource !== "string" ||
    !foundBySources.has(foundByRunSource) ||
    typeof foundByThreadNumber !== "number" ||
    !Number.isSafeInteger(foundByThreadNumber) ||
    foundByThreadNumber < 1
  ) {
    throw new Error("Invalid role candidate found-by.");
  }
  return Object.freeze({
    source: foundByRunSource as RoleCandidateFoundBySource,
    threadId: readUuid(foundByStrategyId),
    threadNumber: foundByThreadNumber,
    title: readBlankableText(foundByThreadTitle),
  });
}

function readRow(value: unknown): RoleCandidateRow {
  if (!isRecord(value) || !hasExactKeys(value, rowKeys)) {
    throw new Error("Invalid role candidate row.");
  }
  const currentState = value.currentState;
  if (!isState(currentState) || typeof value.linkedinOnly !== "boolean") {
    throw new Error("Invalid role candidate row.");
  }
  return Object.freeze({
    candidacyId: readUuid(value.candidacyId),
    currentCompanyName: readOptionalText(value.currentCompanyName),
    currentState,
    currentTitle: readOptionalText(value.currentTitle),
    foundBy: readFoundBy(value),
    fullName: readText(value.fullName),
    linkedinOnly: value.linkedinOnly,
    lockVersion: readLockVersion(value.lockVersion),
    origin: readOrigin(value.origin),
    personId: readUuid(value.personId),
    score: readScore(value.score),
    stateSince: readInstant(value.stateSince),
    tier: readTier(value.tier),
  });
}

function readStateCounts(
  value: unknown,
): Readonly<Record<CandidatePipelineState, number>> {
  if (!isRecord(value) || !hasExactKeys(value, candidatePipelineStates)) {
    throw new Error("Invalid role candidate counts.");
  }
  const counts = {} as Record<CandidatePipelineState, number>;
  for (const state of candidatePipelineStates) {
    const count = value[state];
    if (!isCount(count)) throw new Error("Invalid role candidate counts.");
    counts[state] = count;
  }
  return Object.freeze(counts);
}

function readSummary(
  value: unknown,
  command: LoadRoleCandidatesCommand,
): RoleCandidatesSummary {
  if (!isRecord(value) || !hasExactKeys(value, summaryKeys)) {
    throw new Error("Invalid role candidate summary.");
  }
  const stateCounts = readStateCounts(value.stateCounts);
  const total = candidatePipelineStates.reduce(
    (sum, state) => sum + stateCounts[state],
    0,
  );
  const filteredTotal =
    command.state === null ? total : stateCounts[command.state];
  if (
    readUuid(value.roleId).toLowerCase() !== command.roleId.toLowerCase() ||
    value.total !== total ||
    value.filteredTotal !== filteredTotal ||
    value.offset !== command.offset ||
    value.limit !== command.limit ||
    value.pageCount !== Math.ceil(filteredTotal / command.limit)
  ) {
    throw new Error("Invalid role candidate summary.");
  }
  return Object.freeze({
    filteredTotal,
    limit: command.limit,
    offset: command.offset,
    pageCount: Math.ceil(filteredTotal / command.limit),
    roleId: command.roleId,
    stateCounts,
    total,
  });
}

/** A person's saved headline or a Member's display name may be blank; a blank
 * one is shown as absent rather than refusing the whole read. */
function readBlankableText(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string") {
    throw new Error("Invalid role candidate text.");
  }
  return value.trim() === "" ? null : value;
}

function readProfile(value: unknown): SourcingReviewFacetsProfile | null {
  if (value === null) return null;
  if (!isRecord(value) || !hasExactKeys(value, profileKeys)) {
    throw new Error("Invalid role candidate profile.");
  }
  const schemaVersion = value.profileSchemaVersion;
  if (
    typeof schemaVersion !== "number" ||
    !Number.isSafeInteger(schemaVersion)
  ) {
    throw new Error("Invalid role candidate profile.");
  }
  const profile = decodeCandidateReviewProfile(schemaVersion, value.profile);
  return profile === null
    ? Object.freeze({ status: "unsupported_profile" as const })
    : Object.freeze({ profile, schemaVersion, status: "loaded" as const });
}

function readHistoryEvent(value: unknown): RoleCandidateHistoryEvent {
  if (!isRecord(value) || !hasExactKeys(value, historyEventKeys)) {
    throw new Error("Invalid role candidate history.");
  }
  const { actorKind, fromState, sequenceNumber, toState } = value;
  if (
    typeof actorKind !== "string" ||
    !historyActorKinds.has(actorKind) ||
    !isState(toState) ||
    (fromState !== null && !isState(fromState)) ||
    typeof sequenceNumber !== "number" ||
    !Number.isSafeInteger(sequenceNumber) ||
    sequenceNumber < 1
  ) {
    throw new Error("Invalid role candidate history.");
  }
  const actorDisplayName = readBlankableText(value.actorDisplayName);
  if (actorKind !== "member" && actorDisplayName !== null) {
    throw new Error("Invalid role candidate history.");
  }
  return Object.freeze({
    actorDisplayName,
    actorKind: actorKind as RoleCandidateHistoryActorKind,
    fromState,
    occurredAt: readInstant(value.occurredAt),
    sequenceNumber,
    toState,
  });
}

/** The history must be the candidacy's whole record: it replays through the
 * pipeline graph from its opening event to the state and the time the
 * candidacy reports. */
function readHistory(
  value: unknown,
  currentState: CandidatePipelineState,
  stateSince: Date,
): readonly RoleCandidateHistoryEvent[] {
  if (!Array.isArray(value)) throw new Error("Invalid role candidate history.");
  const events = (value as unknown[]).map(readHistoryEvent);
  const replay = replayCandidateHistory(
    events.map((event) => ({
      from: event.fromState,
      sequenceNumber: event.sequenceNumber,
      to: event.toState,
    })),
  );
  const last = events[events.length - 1];
  if (
    !replay.ok ||
    replay.value.state !== currentState ||
    last === undefined ||
    last.occurredAt.getTime() !== stateSince.getTime()
  ) {
    throw new Error("Invalid role candidate history.");
  }
  return Object.freeze(events);
}

function readDetail(
  value: unknown,
  command: LoadRoleCandidateDetailCommand,
): RoleCandidateDetail {
  if (!isRecord(value) || !hasExactKeys(value, detailKeys)) {
    throw new Error("Invalid role candidate detail.");
  }
  const currentState = value.currentState;
  if (
    !isState(currentState) ||
    typeof value.linkedinOnly !== "boolean" ||
    readUuid(value.candidacyId).toLowerCase() !==
      command.candidacyId.toLowerCase()
  ) {
    throw new Error("Invalid role candidate detail.");
  }
  const stateSince = readInstant(value.stateSince);
  return Object.freeze({
    candidacyId: command.candidacyId,
    currentCompanyName: readOptionalText(value.currentCompanyName),
    currentState,
    currentTitle: readOptionalText(value.currentTitle),
    foundBy: readFoundBy(value),
    fullName: readText(value.fullName),
    headline: readBlankableText(value.headline),
    history: readHistory(value.history, currentState, stateSince),
    linkedinOnly: value.linkedinOnly,
    origin: readOrigin(value.origin),
    profile: readProfile(value.profile),
    score: readScore(value.score),
    stateSince,
    tier: readTier(value.tier),
  });
}

function validDetailCommand(command: LoadRoleCandidateDetailCommand): boolean {
  return [
    command.actorMemberId,
    command.actorAuthUserId,
    command.roleId,
    command.candidacyId,
  ].every(isUuid);
}

function validCommand(command: LoadRoleCandidatesCommand): boolean {
  return (
    [command.actorMemberId, command.actorAuthUserId, command.roleId].every(
      isUuid,
    ) &&
    (command.state === null || isState(command.state)) &&
    Number.isSafeInteger(command.offset) &&
    command.offset >= 0 &&
    command.offset <= 2_147_483_647 &&
    Number.isSafeInteger(command.limit) &&
    command.limit >= 1 &&
    command.limit <= roleCandidatesMaximumPageSize
  );
}

export function createRoleCandidatesRepository(
  execute: RoleCandidatesQueryExecutor,
  createError: () => Error = () =>
    new Error("Role candidates database unavailable."),
): RoleCandidatesPort {
  return Object.freeze({
    async loadRoleCandidates(
      command: LoadRoleCandidatesCommand,
    ): Promise<LoadRoleCandidatesOutcome> {
      try {
        if (!validCommand(command)) {
          return Object.freeze({ outcome: "invalid_request" as const });
        }
        const rows = await execute`
          select outcome, row_json as "rowJson", summary_json as "summaryJson"
          from private.load_role_candidates_v3(
            ${command.actorMemberId}::uuid, ${command.actorAuthUserId}::uuid,
            ${command.roleId}::uuid, ${command.state}::text,
            ${command.offset}::integer, ${command.limit}::integer)`;
        if (!Array.isArray(rows) || rows.length === 0) {
          throw new Error("Invalid role candidates result.");
        }
        const records = (rows as unknown[]).map((row) => {
          if (!isRecord(row) || !hasExactKeys(row, resultKeys)) {
            throw new Error("Invalid role candidates result.");
          }
          return row;
        });
        const [first, ...rest] = records;
        if (first === undefined) {
          throw new Error("Invalid role candidates result.");
        }
        if (typeof first.outcome === "string" && refusals.has(first.outcome)) {
          if (
            rest.length !== 0 ||
            first.rowJson !== null ||
            first.summaryJson !== null
          ) {
            throw new Error("Invalid role candidates result.");
          }
          return Object.freeze({
            outcome: first.outcome,
          }) as LoadRoleCandidatesOutcome;
        }
        if (
          first.outcome !== "loaded" ||
          first.rowJson !== null ||
          rest.some(
            (row) => row.outcome !== "loaded" || row.summaryJson !== null,
          )
        ) {
          throw new Error("Invalid role candidates result.");
        }
        const summary = readSummary(first.summaryJson, command);
        const candidates = rest.map((row) => readRow(row.rowJson));
        const expectedRows = Math.min(
          command.limit,
          Math.max(0, summary.filteredTotal - command.offset),
        );
        if (
          candidates.length !== expectedRows ||
          candidates.some(
            (row) =>
              command.state !== null && row.currentState !== command.state,
          ) ||
          new Set(candidates.map((row) => row.candidacyId)).size !==
            candidates.length
        ) {
          throw new Error("Invalid role candidates page.");
        }
        return Object.freeze({
          outcome: "loaded" as const,
          rows: Object.freeze(candidates),
          summary,
        });
      } catch {
        throw createError();
      }
    },
    async loadRoleCandidateDetail(
      command: LoadRoleCandidateDetailCommand,
    ): Promise<LoadRoleCandidateDetailOutcome> {
      try {
        if (!validDetailCommand(command)) {
          return Object.freeze({ outcome: "invalid_request" as const });
        }
        const rows = await execute`
          select outcome, detail_json as "detailJson"
          from private.load_role_candidate_detail_v3(
            ${command.actorMemberId}::uuid, ${command.actorAuthUserId}::uuid,
            ${command.roleId}::uuid, ${command.candidacyId}::uuid)`;
        const [row, ...rest] = Array.isArray(rows) ? (rows as unknown[]) : [];
        if (
          rest.length !== 0 ||
          !isRecord(row) ||
          !hasExactKeys(row, detailResultKeys)
        ) {
          throw new Error("Invalid role candidate detail result.");
        }
        if (
          typeof row.outcome === "string" &&
          detailRefusals.has(row.outcome)
        ) {
          if (row.detailJson !== null) {
            throw new Error("Invalid role candidate detail result.");
          }
          return Object.freeze({
            outcome: row.outcome,
          }) as LoadRoleCandidateDetailOutcome;
        }
        if (row.outcome !== "loaded") {
          throw new Error("Invalid role candidate detail result.");
        }
        return Object.freeze({
          detail: readDetail(row.detailJson, command),
          outcome: "loaded" as const,
        });
      } catch {
        throw createError();
      }
    },
  });
}
