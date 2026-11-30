/**
 * PRO-765. A stored profile is looked at again through one Crustdata lookup by LinkedIn URL, when the
 * talent pool is about to match the person, when they wait in a Role's Ready pool and the profile is stale,
 * and when a Member asks. A request is a row in PostgreSQL; this module claims requests and, for each,
 * asks the database for admission before every call:
 *
 * 1. begin re-checks the request, applies the account's Crustdata pacing, the refresh daily share and the
 *    talent intelligence cap, and writes the reservation and the dispatching row before the call, so a
 *    call a crash left behind is never sent again and a person is never paid for twice in a UTC day;
 * 2. the call is made outside every transaction, with a deadline;
 * 3. the answer is bounded here (the sourcing normaliser decides what a profile is, the domain decides
 *    whether it shows a move) and settled with the credits Crustdata reported.
 *
 * Provider answers are classified by the adapter and settled here; nothing the provider said is stored
 * except the normalised profile and a closed code. A step result carries identifiers, codes and counts
 * only: no name, URL, title, employer or profile.
 */

import {
  careerFactsFiguresAsOf,
  detectPersonProfileMove,
  personProfileRefreshIdempotencyKeyMaximum,
  type CareerFactsProvider,
  type CareerHistoryInput,
  type PersonProfileMove,
  type PersonProfileRefreshAnswer,
  type PersonProfileRefreshBeginOutcome,
  type PersonProfileRefreshClaimOutcome,
  type PersonProfileRefreshErrorCode,
  type PersonProfileRefreshHistoryOutcome,
  type PersonProfileRefreshLoadOutcome,
  type PersonProfileRefreshNotRefreshableReason,
  type PersonProfileRefreshOutcome,
  type PersonProfileRefreshQueueOutcome,
  type PersonProfileRefreshRecordOutcome,
  type PersonProfileRefreshRequestOutcome,
  type PersonProfileRefreshRequestedFor,
  type PersonProfileRefreshResultCode,
  type PersonProfileRefreshStatus,
  type PersonProfileRefreshStopReason,
} from "@provena/domain";

import type { SourcingRunNormalizedRow } from "@provena/contracts";

import { normalizeSourcingSearchRow } from "../sourcing-run-normalizer.ts";
import type { TalentIntelligenceActor } from "./spend.ts";

// ---------------------------------------------------------------------------
// The provider port
// ---------------------------------------------------------------------------

export type PersonProfileRefreshCallContext = Readonly<{
  correlationId: string;
  deadline: Date;
}>;

/**
 * How one paid call ended. `matched` carries the provider's own object for the person, which only the
 * normaliser reads. `not_found` and `redacted` are answers for a URL Crustdata has no profile for. `refused`
 * is an answer before any charge, `failed` an error that may have reported one, and `ambiguous` a call that
 * may have been charged and whose answer nobody could read.
 */
export type PersonProfileRefreshFetchOutcome =
  | Readonly<{
      outcome: "matched";
      personData: Record<string, unknown>;
      /** Null when Crustdata reported none. */
      creditsUsedMilli: number | null;
    }>
  | Readonly<{
      outcome: "not_found" | "redacted";
      creditsUsedMilli: number | null;
    }>
  | Readonly<{
      outcome: "refused";
      errorCode: PersonProfileRefreshErrorCode;
      retryAfterMs: number | null;
    }>
  | Readonly<{
      outcome: "failed";
      errorCode: PersonProfileRefreshErrorCode;
      creditsUsedMilli: number | null;
    }>
  | Readonly<{
      outcome: "ambiguous";
      errorCode: "provider_timeout" | "provider_unavailable";
      creditsUsedMilli: number | null;
    }>;

export interface PersonProfileRefreshProviderPort {
  /** One person per call, asked for by canonical LinkedIn URL. */
  readonly refresh: (
    linkedinUrl: string,
    context: PersonProfileRefreshCallContext,
  ) => Promise<PersonProfileRefreshFetchOutcome>;
}

// ---------------------------------------------------------------------------
// What the doors answer
// ---------------------------------------------------------------------------

/** A request as a caller sees it: never the cost, the reservation, the Member, a snapshot or the key. */
export type PersonProfileRefreshView = Readonly<{
  refreshId: string;
  requestedFor: PersonProfileRefreshRequestedFor;
  roleId: string | null;
  status: PersonProfileRefreshStatus;
  outcome: PersonProfileRefreshOutcome | null;
  resultCode: PersonProfileRefreshResultCode | null;
  requestedAt: Date;
  checkedAt: Date | null;
}>;

export type RequestPersonProfileRefreshPortResult = Readonly<{
  outcome: PersonProfileRefreshRequestOutcome;
  /** Set for requested and already_requested. */
  refresh: PersonProfileRefreshView | null;
  /** Set for recently_checked and not_found_recently: when the person may be asked about again. */
  nextEligibleAt: Date | null;
  /** Set for not_refreshable. */
  reason: PersonProfileRefreshNotRefreshableReason | null;
}>;

export type PersonProfileRefreshMoveView = Readonly<{
  fromName: string | null;
  toName: string | null;
  fromMarketCompanyId: string | null;
  toMarketCompanyId: string | null;
  movedMonth: string | null;
  detectedAt: Date;
}>;

export type PersonProfileRefreshesView = Readonly<{
  personId: string;
  /** The date the current profile is as of. */
  profileObservedAt: Date | null;
  lastCheckedAt: Date | null;
  lastOutcome: PersonProfileRefreshOutcome | null;
  stale: boolean;
  /** When a new request may be made; null once it may. */
  nextEligibleAt: Date | null;
  refreshable: boolean;
  openRefresh: PersonProfileRefreshView | null;
  refreshes: readonly PersonProfileRefreshView[];
  moves: readonly PersonProfileRefreshMoveView[];
}>;

export type LoadPersonProfileRefreshesPortResult =
  | Readonly<{
      outcome: Extract<PersonProfileRefreshLoadOutcome, "loaded">;
      refreshes: PersonProfileRefreshesView;
    }>
  | Readonly<{
      outcome: Exclude<PersonProfileRefreshLoadOutcome, "loaded">;
    }>;

export type ClaimedPersonProfileRefresh = Readonly<{
  refreshId: string;
  requestedFor: PersonProfileRefreshRequestedFor;
}>;

export type ClaimPersonProfileRefreshesPortResult =
  | Readonly<{
      outcome: Extract<PersonProfileRefreshClaimOutcome, "claimed">;
      interruptedCount: number;
      refreshes: readonly ClaimedPersonProfileRefresh[];
    }>
  | Readonly<{
      outcome: Extract<PersonProfileRefreshClaimOutcome, "empty">;
      interruptedCount: number;
      refreshes: readonly [];
    }>
  | Readonly<{
      outcome: Extract<PersonProfileRefreshClaimOutcome, "invalid_request">;
    }>;

export type QueueReadyPoolProfileRefreshesPortResult = Readonly<{
  outcome: PersonProfileRefreshQueueOutcome;
  /** Set for queued and empty. */
  queuedCount: number | null;
}>;

export type BeginPersonProfileRefreshPortResult = Readonly<{
  outcome: PersonProfileRefreshBeginOutcome;
  /** Set for an admitted call: the canonical URL to ask for. */
  linkedinUrl: string | null;
  previousSnapshotId: string | null;
  /** The career history of the profile the person holds, null when it is redacted or cannot be read. */
  previousHistory: CareerHistoryInput | null;
  /** Set for ended. */
  resultCode: PersonProfileRefreshResultCode | null;
  /** Set when the account's Crustdata pacing makes the caller wait. */
  nextEligibleAt: Date | null;
}>;

export type ReadProfileCareerHistoryPortResult =
  | Readonly<{
      outcome: Extract<PersonProfileRefreshHistoryOutcome, "read">;
      /** Null when the history does not read as one the career facts know. */
      history: CareerHistoryInput | null;
    }>
  | Readonly<{
      outcome: Extract<PersonProfileRefreshHistoryOutcome, "invalid_request">;
    }>;

/** What the record door stores of a matched answer: the normalised row, without its rank. */
export type PersonProfileRefreshStoredRow = Readonly<
  Omit<SourcingRunNormalizedRow, "providerRank">
>;

/** The change of employer the move rule found, in the exact fields the record door takes. */
export type PersonProfileRefreshMoveRecord = Readonly<{
  fromName: string | null;
  fromProvider: CareerFactsProvider;
  fromProviderCompanyId: string | null;
  fromDomain: string | null;
  toName: string | null;
  toProviderCompanyId: string | null;
  toDomain: string | null;
  movedMonth: string | null;
}>;

export type RecordPersonProfileRefreshCommand = Readonly<{
  refreshId: string;
}> &
  (
    | Readonly<{
        answer: Extract<PersonProfileRefreshAnswer, "matched">;
        creditsUsedMilli: number | null;
        row: PersonProfileRefreshStoredRow;
        move: PersonProfileRefreshMoveRecord | null;
      }>
    | Readonly<{
        answer: Extract<PersonProfileRefreshAnswer, "not_found" | "redacted">;
        creditsUsedMilli: number | null;
      }>
    | Readonly<{
        answer: Extract<PersonProfileRefreshAnswer, "refused">;
        errorCode: PersonProfileRefreshErrorCode;
        retryAfterMs: number | null;
      }>
    | Readonly<{
        answer: Extract<PersonProfileRefreshAnswer, "failed">;
        errorCode: PersonProfileRefreshErrorCode;
        creditsUsedMilli: number | null;
      }>
    | Readonly<{
        answer: Extract<PersonProfileRefreshAnswer, "ambiguous">;
        errorCode: "provider_timeout" | "provider_unavailable";
        creditsUsedMilli: number | null;
      }>
  );

export type RecordPersonProfileRefreshPortResult = Readonly<{
  outcome: PersonProfileRefreshRecordOutcome;
  /** Set for recorded: what the refresh found, or null when it ended without a profile or an outcome. */
  refreshOutcome: PersonProfileRefreshOutcome | null;
  resultCode: PersonProfileRefreshResultCode | null;
}>;

/** What the worker runtime calls. */
export interface PersonProfileRefreshWorkerPort {
  requestPersonProfileRefreshForPoolMatch: (
    command: Readonly<{
      personId: string;
      roleId: string;
      idempotencyKey: string;
      correlationId: string;
    }>,
  ) => Promise<RequestPersonProfileRefreshPortResult>;
  queueReadyPoolProfileRefreshes: (
    command: Readonly<{ limit: number; correlationId: string }>,
  ) => Promise<QueueReadyPoolProfileRefreshesPortResult>;
  claimPersonProfileRefreshes: (
    command: Readonly<{
      limit: number;
      excludedRefreshIds: readonly string[];
    }>,
  ) => Promise<ClaimPersonProfileRefreshesPortResult>;
  beginPersonProfileRefresh: (
    command: Readonly<{ refreshId: string }>,
  ) => Promise<BeginPersonProfileRefreshPortResult>;
  readProfileCareerHistory: (
    command: Readonly<{
      provider: CareerFactsProvider;
      schemaVersion: number;
      profileJson: unknown;
    }>,
  ) => Promise<ReadProfileCareerHistoryPortResult>;
  recordPersonProfileRefresh: (
    command: RecordPersonProfileRefreshCommand,
  ) => Promise<RecordPersonProfileRefreshPortResult>;
}

/** What the web runtime calls. */
export interface PersonProfileRefreshMemberPort {
  requestPersonProfileRefresh: (
    command: TalentIntelligenceActor &
      Readonly<{
        personId: string;
        roleId: string | null;
        idempotencyKey: string;
        correlationId: string;
      }>,
  ) => Promise<RequestPersonProfileRefreshPortResult>;
  loadPersonProfileRefreshes: (
    command: TalentIntelligenceActor & Readonly<{ personId: string }>,
  ) => Promise<LoadPersonProfileRefreshesPortResult>;
}

// ---------------------------------------------------------------------------
// The use cases a person or the pool asks through
// ---------------------------------------------------------------------------

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

function isUuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}

function isIdempotencyKey(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    [...value].length <= personProfileRefreshIdempotencyKeyMaximum
  );
}

const refused: RequestPersonProfileRefreshPortResult = Object.freeze({
  outcome: "invalid_request",
  refresh: null,
  nextEligibleAt: null,
  reason: null,
});

/**
 * A Member asks for a refresh of one person, optionally for a Role. A malformed id or key is refused here
 * without a call; the door checks the Member first and answers every business refusal as an outcome.
 */
export async function requestPersonProfileRefreshForMember(
  dependencies: Readonly<{
    port: Pick<PersonProfileRefreshMemberPort, "requestPersonProfileRefresh">;
  }>,
  command: TalentIntelligenceActor &
    Readonly<{
      personId: string;
      roleId: string | null;
      idempotencyKey: string;
      correlationId: string;
    }>,
): Promise<RequestPersonProfileRefreshPortResult> {
  if (
    !isUuid(command.actorMemberId) ||
    !isUuid(command.actorAuthUserId) ||
    !isUuid(command.personId) ||
    (command.roleId !== null && !isUuid(command.roleId)) ||
    !isUuid(command.correlationId) ||
    !isIdempotencyKey(command.idempotencyKey)
  ) {
    return refused;
  }
  return dependencies.port.requestPersonProfileRefresh(command);
}

/** What a Member sees of one person's refreshes, moves and next possible request. */
export async function loadPersonProfileRefreshesForMember(
  dependencies: Readonly<{
    port: Pick<PersonProfileRefreshMemberPort, "loadPersonProfileRefreshes">;
  }>,
  command: TalentIntelligenceActor & Readonly<{ personId: string }>,
): Promise<LoadPersonProfileRefreshesPortResult> {
  if (
    !isUuid(command.actorMemberId) ||
    !isUuid(command.actorAuthUserId) ||
    !isUuid(command.personId)
  ) {
    return Object.freeze({ outcome: "person_not_found" });
  }
  return dependencies.port.loadPersonProfileRefreshes(command);
}

/**
 * The talent pool asks for a refresh before it matches a person to a Role. The Role is required. A
 * malformed id or key is refused here without a call.
 */
export async function requestPersonProfileRefreshForPoolMatch(
  dependencies: Readonly<{
    port: Pick<
      PersonProfileRefreshWorkerPort,
      "requestPersonProfileRefreshForPoolMatch"
    >;
  }>,
  command: Readonly<{
    personId: string;
    roleId: string;
    idempotencyKey: string;
    correlationId: string;
  }>,
): Promise<RequestPersonProfileRefreshPortResult> {
  if (
    !isUuid(command.personId) ||
    !isUuid(command.roleId) ||
    !isUuid(command.correlationId) ||
    !isIdempotencyKey(command.idempotencyKey)
  ) {
    return refused;
  }
  return dependencies.port.requestPersonProfileRefreshForPoolMatch(command);
}

export type PersonProfileRefreshUpkeepResult = Readonly<{
  interruptedCount: number;
}>;

/**
 * The upkeep every claim does and nothing else that matters: the paid attempts a crash left behind end as
 * interrupted and the requests nobody worked in 14 days expire. It runs when no call may be made, so a
 * request does not stay open, and keep answering `already_requested`, for as long as the gate is off. The
 * claim it asks for names one request that nothing works. No call is begun, reserved or sent.
 */
export async function endAbandonedPersonProfileRefreshes(dependencies: {
  doors: Pick<PersonProfileRefreshWorkerPort, "claimPersonProfileRefreshes">;
}): Promise<PersonProfileRefreshUpkeepResult> {
  const claim = await dependencies.doors.claimPersonProfileRefreshes({
    excludedRefreshIds: [],
    limit: 1,
  });
  if (claim.outcome === "invalid_request") {
    throw new Error("person_profile_refresh_claim_refused");
  }
  return Object.freeze({ interruptedCount: claim.interruptedCount });
}

/** The most Ready pool requests the hourly run keeps open. */
export const readyPoolQueueLimit = 25;

export type ReadyPoolQueueResult = Readonly<{
  outcome: PersonProfileRefreshQueueOutcome;
  queuedCount: number;
}>;

/** One door call that tops up the Ready pool's requests. It names no person. */
export async function queueReadyPoolProfileRefreshes(
  dependencies: Readonly<{
    doors: Pick<
      PersonProfileRefreshWorkerPort,
      "queueReadyPoolProfileRefreshes"
    >;
  }>,
  command: Readonly<{ correlationId: string }>,
): Promise<ReadyPoolQueueResult> {
  const queued = await dependencies.doors.queueReadyPoolProfileRefreshes({
    correlationId: command.correlationId,
    limit: readyPoolQueueLimit,
  });
  if (queued.outcome === "invalid_request" || queued.queuedCount === null) {
    throw new Error("person_profile_refresh_queue_refused");
  }
  return Object.freeze({
    outcome: queued.outcome,
    queuedCount: queued.queuedCount,
  });
}

// ---------------------------------------------------------------------------
// One step
// ---------------------------------------------------------------------------

export type PersonProfileRefreshStepDependencies = Readonly<{
  doors: Pick<
    PersonProfileRefreshWorkerPort,
    | "beginPersonProfileRefresh"
    | "claimPersonProfileRefreshes"
    | "readProfileCareerHistory"
    | "recordPersonProfileRefresh"
  >;
  provider: PersonProfileRefreshProviderPort;
  now?: () => Date;
}>;

export type PersonProfileRefreshStepCounts = Readonly<{
  claimed: number;
  admitted: number;
  changed: number;
  unchanged: number;
  moved: number;
  /** A move the domain found that the database did not store, or a move sent with an unchanged answer. */
  moveNotStored: number;
  notFound: number;
  failed: number;
  ambiguous: number;
  released: number;
  ended: number;
  interrupted: number;
}>;

export type PersonProfileRefreshStepResult = Readonly<{
  /**
   * `continue`: more requests may remain, claim again with `excluded`. `sleep`: the account's pacing, or a
   * provider that asked to be left alone for a while, wants a wait until `sleepUntil`, then a claim again.
   * `stopped`: the run ends with `stopReason` and the rest wait for the next run. `done`: nothing is left.
   */
  outcome: "continue" | "sleep" | "stopped" | "done";
  /** The requests this run has finished with, to leave out of the next claim: ids only. */
  excluded: readonly string[];
  sleepUntil: string | null;
  stopReason: PersonProfileRefreshStopReason | null;
  counts: PersonProfileRefreshStepCounts;
}>;

const emptyCounts: PersonProfileRefreshStepCounts = Object.freeze({
  admitted: 0,
  ambiguous: 0,
  changed: 0,
  claimed: 0,
  ended: 0,
  failed: 0,
  interrupted: 0,
  moveNotStored: 0,
  moved: 0,
  notFound: 0,
  released: 0,
  unchanged: 0,
});

export const personProfileRefreshStepBatchSize = 5;
const callDeadlineMilliseconds = 30_000;
/** A provider that asks to be left alone for longer than this ends the run. */
const maximumSleepMilliseconds = 60 * 60 * 1000;
const retryAfterMaximumMilliseconds = 86_400_000;
const excludedMaximum = 500;
const textMaximum = 300;
const companyIdMaximum = 200;
const domainMaximum = 253;

/** The codes that end the whole run: no later request would fare differently. */
const accountStopReasons: ReadonlySet<string> = new Set<string>([
  "provider_not_configured",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_not_entitled",
] satisfies PersonProfileRefreshStopReason[]);

function accountStopReason(
  errorCode: PersonProfileRefreshErrorCode | null,
): PersonProfileRefreshStopReason | null {
  return errorCode !== null && accountStopReasons.has(errorCode)
    ? (errorCode as PersonProfileRefreshStopReason)
    : null;
}

/** Trimmed text the door can hold, or null: the name of an employer is never sent whole or not at all. */
function boundedText(value: string | null, maximum: number): string | null {
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed === "" || [...trimmed].length > maximum ? null : trimmed;
}

function moveRecordOf(
  move: Extract<PersonProfileMove, { kind: "moved" }>,
): PersonProfileRefreshMoveRecord {
  return Object.freeze({
    fromName: boundedText(move.from.name, textMaximum),
    fromProvider: move.from.provider,
    fromProviderCompanyId: boundedText(
      move.from.providerCompanyId,
      companyIdMaximum,
    ),
    fromDomain: boundedText(move.from.domain, domainMaximum),
    toName: boundedText(move.to.name, textMaximum),
    toProviderCompanyId: boundedText(
      move.to.providerCompanyId,
      companyIdMaximum,
    ),
    toDomain: boundedText(move.to.domain, domainMaximum),
    movedMonth: move.movedMonth,
  });
}

type RequestResult =
  | Readonly<{ kind: "handled" }>
  | Readonly<{ kind: "stop"; reason: PersonProfileRefreshStopReason }>
  | Readonly<{ kind: "wait"; until: Date }>;

const handled: RequestResult = Object.freeze({ kind: "handled" });

/**
 * Runs one claim of at most five requests, one at a time because the account's pacing admits one call
 * after another. A request is finished with whatever became of it and is left out of the rest of the run,
 * so a request a provider refused without a charge is tried again in a later run, not in a loop.
 *
 * A stop is one of: the talent intelligence cap, the refresh daily share, an account-level provider
 * failure, or a provider that asked for more than an hour of quiet. A paid answer already received is
 * settled first. A call whose settlement never ran stays dispatching, and the next claim after 15 minutes
 * ends it as interrupted, so a person is never paid for twice in a day.
 *
 * A door that answers what it should never answer, or a database failure, throws, so the workflow retries
 * the step: begin then finds the request already dispatching and does not send it again.
 */
export async function runPersonProfileRefreshStep(
  dependencies: PersonProfileRefreshStepDependencies,
  command: Readonly<{
    excludedRefreshIds: readonly string[];
    correlationId: string;
  }>,
): Promise<PersonProfileRefreshStepResult> {
  const { doors, provider } = dependencies;
  const now = dependencies.now ?? (() => new Date());
  const counts = { ...emptyCounts };
  const excluded = new Set(command.excludedRefreshIds);

  const result = (
    outcome: PersonProfileRefreshStepResult["outcome"],
    fields: Partial<Omit<PersonProfileRefreshStepResult, "outcome">> = {},
  ): PersonProfileRefreshStepResult =>
    Object.freeze({
      counts: Object.freeze({ ...counts }),
      excluded: Object.freeze([...excluded].slice(-excludedMaximum)),
      sleepUntil: null,
      stopReason: null,
      ...fields,
      outcome,
    });

  const claim = await doors.claimPersonProfileRefreshes({
    excludedRefreshIds: [...excluded].slice(-excludedMaximum),
    limit: personProfileRefreshStepBatchSize,
  });
  if (claim.outcome === "invalid_request") {
    throw new Error("person_profile_refresh_claim_refused");
  }
  counts.interrupted += claim.interruptedCount;
  if (claim.outcome === "empty") {
    return result("done", { stopReason: "nothing_left" });
  }

  const context = (): PersonProfileRefreshCallContext =>
    Object.freeze({
      correlationId: command.correlationId,
      deadline: new Date(now().getTime() + callDeadlineMilliseconds),
    });

  const waitOrStop = (until: Date): RequestResult =>
    until.getTime() - now().getTime() > maximumSleepMilliseconds
      ? Object.freeze({ kind: "stop", reason: "provider_rate_limited" })
      : Object.freeze({ kind: "wait", until });

  const settle = async (
    settlement: RecordPersonProfileRefreshCommand,
  ): Promise<RecordPersonProfileRefreshPortResult> => {
    const recorded = await doors.recordPersonProfileRefresh(settlement);
    if (recorded.outcome === "invalid_request") {
      throw new Error("person_profile_refresh_settlement_refused");
    }
    if (recorded.outcome === "not_found") {
      throw new Error("person_profile_refresh_missing");
    }
    return recorded;
  };

  const settleMatched = async (
    refreshId: string,
    fetched: Extract<PersonProfileRefreshFetchOutcome, { outcome: "matched" }>,
    linkedinUrl: string,
    previousHistory: CareerHistoryInput | null,
  ): Promise<RecordPersonProfileRefreshPortResult> => {
    const normalized = await normalizeSourcingSearchRow(fetched.personData, 1);
    if (!normalized.accepted) {
      return settle({
        answer: "failed",
        creditsUsedMilli: fetched.creditsUsedMilli,
        errorCode: "payload_refused",
        refreshId,
      });
    }
    const normal = normalized.row;
    const row: PersonProfileRefreshStoredRow = Object.freeze({
      contentChecksum: normal.contentChecksum,
      currentCompanyName: normal.currentCompanyName,
      currentTitle: normal.currentTitle,
      firstName: normal.firstName,
      fullName: normal.fullName,
      headline: normal.headline,
      lastName: normal.lastName,
      linkedinUrl: normal.linkedinUrl ?? linkedinUrl,
      photoUrl: normal.photoUrl,
      profileJson: normal.profileJson,
      providerPersonId: normal.providerPersonId,
    });
    const read = await doors.readProfileCareerHistory({
      profileJson: row.profileJson,
      provider: "crust",
      schemaVersion: 4,
    });
    const nextHistory = read.outcome === "read" ? read.history : null;
    const found =
      nextHistory === null
        ? null
        : detectPersonProfileMove(
            previousHistory,
            nextHistory,
            careerFactsFiguresAsOf(now()),
          );
    const move =
      found !== null && found.kind === "moved" ? moveRecordOf(found) : null;
    let recorded = await doors.recordPersonProfileRefresh({
      answer: "matched",
      creditsUsedMilli: fetched.creditsUsedMilli,
      move,
      refreshId,
      row,
    });
    if (recorded.outcome === "invalid_request") {
      // The answer was paid for but cannot be stored as it is: the call ends failed at what Crustdata
      // reported, instead of staying dispatching.
      recorded = await settle({
        answer: "failed",
        creditsUsedMilli: fetched.creditsUsedMilli,
        errorCode: "payload_refused",
        refreshId,
      });
    } else if (recorded.outcome === "not_found") {
      throw new Error("person_profile_refresh_missing");
    }
    if (
      move !== null &&
      recorded.outcome === "recorded" &&
      recorded.refreshOutcome !== "moved"
    ) {
      counts.moveNotStored += 1;
    }
    return recorded;
  };

  const handleRefresh = async (
    refresh: ClaimedPersonProfileRefresh,
  ): Promise<RequestResult> => {
    counts.claimed += 1;
    const admission = await doors.beginPersonProfileRefresh({
      refreshId: refresh.refreshId,
    });
    switch (admission.outcome) {
      case "waiting":
        if (admission.nextEligibleAt === null) {
          throw new Error("person_profile_refresh_admission_invalid");
        }
        return waitOrStop(admission.nextEligibleAt);
      case "cap_reached":
      case "daily_limit_reached":
        return Object.freeze({ kind: "stop", reason: admission.outcome });
      case "ended":
        counts.ended += 1;
        return handled;
      case "not_eligible":
      case "not_found":
        return handled;
      case "invalid_request":
        throw new Error("person_profile_refresh_admission_invalid");
      case "admitted":
        break;
    }
    if (admission.linkedinUrl === null) {
      throw new Error("person_profile_refresh_admission_invalid");
    }
    counts.admitted += 1;

    let fetched: PersonProfileRefreshFetchOutcome;
    try {
      fetched = await provider.refresh(admission.linkedinUrl, context());
    } catch {
      // The call may have left the process, so it is settled as unreadable.
      fetched = {
        creditsUsedMilli: null,
        errorCode: "provider_unavailable",
        outcome: "ambiguous",
      };
    }

    switch (fetched.outcome) {
      case "matched": {
        const recorded = await settleMatched(
          refresh.refreshId,
          fetched,
          admission.linkedinUrl,
          admission.previousHistory,
        );
        if (recorded.outcome === "recorded") {
          switch (recorded.refreshOutcome) {
            case "changed":
              counts.changed += 1;
              break;
            case "unchanged":
              counts.unchanged += 1;
              break;
            case "moved":
              counts.moved += 1;
              break;
            case "not_found":
              counts.notFound += 1;
              break;
            case null:
              counts.failed += 1;
              break;
          }
        }
        return handled;
      }
      case "not_found":
      case "redacted":
        await settle({
          answer: fetched.outcome,
          creditsUsedMilli: fetched.creditsUsedMilli,
          refreshId: refresh.refreshId,
        });
        counts.notFound += 1;
        return handled;
      case "refused": {
        const retryAfterMs =
          fetched.retryAfterMs === null
            ? null
            : Math.min(
                Math.max(Math.trunc(fetched.retryAfterMs), 0),
                retryAfterMaximumMilliseconds,
              );
        const recorded = await settle({
          answer: "refused",
          errorCode: fetched.errorCode,
          refreshId: refresh.refreshId,
          retryAfterMs,
        });
        if (recorded.outcome === "released") counts.released += 1;
        else if (recorded.outcome === "recorded") counts.ended += 1;
        const stop = accountStopReason(fetched.errorCode);
        if (stop !== null) return Object.freeze({ kind: "stop", reason: stop });
        if (
          fetched.errorCode === "provider_rate_limited" &&
          retryAfterMs !== null
        ) {
          return waitOrStop(new Date(now().getTime() + retryAfterMs));
        }
        return handled;
      }
      case "failed":
        await settle({
          answer: "failed",
          creditsUsedMilli: fetched.creditsUsedMilli,
          errorCode: fetched.errorCode,
          refreshId: refresh.refreshId,
        });
        counts.failed += 1;
        return handled;
      case "ambiguous":
        await settle({
          answer: "ambiguous",
          creditsUsedMilli: fetched.creditsUsedMilli,
          errorCode: fetched.errorCode,
          refreshId: refresh.refreshId,
        });
        counts.ambiguous += 1;
        return handled;
    }
  };

  for (const refresh of claim.refreshes) {
    const outcome = await handleRefresh(refresh);
    if (outcome.kind === "stop") {
      excluded.add(refresh.refreshId);
      return result("stopped", { stopReason: outcome.reason });
    }
    if (outcome.kind === "wait") {
      return result("sleep", { sleepUntil: outcome.until.toISOString() });
    }
    excluded.add(refresh.refreshId);
  }
  return result("continue");
}
