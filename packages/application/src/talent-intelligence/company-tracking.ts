/**
 * Direct and peer company tracking. A Member asks to track a company by name or domain, and a job asks
 * for a peer company on behalf of a role study. Either request is matched against the identifiers a
 * tracked company already holds, by an exact identifier or an exact normalised host and never by name.
 * With no match one Exa lookup confirms the company through the same rule a target list uses, and the
 * talent intelligence cap pays for it.
 *
 * The web runtime asks, stops a tracking and settles identifier conflicts. The worker runtime asks for
 * peers and runs one job per queued request, as a step:
 *
 * 1. claim the job, which reads the company text and the text to send;
 * 2. fail closed when the talent intelligence gate or the Exa key is missing;
 * 3. refuse a text that mentions a protected attribute, then pass the shared Exa gate;
 * 4. begin, which writes the dispatching state and reserves the lookup's price from the cap in one
 *    transaction, so the paid call is fenced;
 * 5. send one lookup and record the answer and its cost.
 *
 * Exa has no idempotency key, so a crash after the call leaves the request dispatching for the next
 * claim to settle as interrupted instead of sending the company again. Nothing here retries a lookup.
 * A step result carries identifiers and codes only: no company name, domain, Exa id or Crustdata id.
 */

import { marketCompanyTrackRequestedEnvelopeSchema } from "@provena/contracts";
import {
  isCrustCompanyId,
  marketCompanyIdentifierConflictResolutions,
  marketCompanyIdentifierKinds,
  marketTrackingRequestNameMaximum,
  normalizeMarketCompanyDomain,
  type MarketCompanyConflictResolveOutcome,
  type MarketCompanyIdentifierConflictResolution,
  type MarketCompanyIdentifierConflictSource,
  type MarketCompanyIdentifierKind,
  type MarketCompanyPeerTrackingOutcome,
  type MarketCompanyTrackingRequestOutcome,
  type MarketCompanyUntrackOutcome,
  type MarketTrackingBeginOutcome,
  type MarketTrackingDeadLetterOutcome,
  type MarketTrackingFailOutcome,
  type MarketTrackingFailResultCode,
  type MarketTrackingRecordOutcome,
  type MarketTrackingRequestEntryReason,
  type MarketTrackingRequestResultCode,
  type MarketTrackingRequestStatus,
} from "@provena/domain";

import { isUuid } from "../agent-conversation.ts";
import {
  confirmAutonomousSourcingTargetCompany,
  targetLookupFields,
  type AutonomousSourcingLookupRecord,
} from "../autonomous-sourcing-company-confirmation.ts";
import type { SourcingChatExaAdmission } from "../sourcing-chat-tools.ts";
import type { SourcingCompanyLookupPort } from "../sourcing-company-lookup-port.ts";
import type { TalentIntelligenceActor } from "./spend.ts";

// ---------------------------------------------------------------------------
// What the doors show
// ---------------------------------------------------------------------------

/** What a Member may read of a request: ids, codes, the company text and the two days. */
export type MarketTrackingRequestView = Readonly<{
  requestId: string;
  entryReason: MarketTrackingRequestEntryReason;
  status: MarketTrackingRequestStatus;
  resultCode: MarketTrackingRequestResultCode | null;
  name: string | null;
  domain: string | null;
  marketCompanyId: string | null;
  createdAt: Date;
  settledAt: Date | null;
}>;

export type MarketCompanyIdentifierConflictCompany = Readonly<{
  marketCompanyId: string;
  name: string;
  domain: string | null;
  exaCompanyId: string;
}>;

export type MarketCompanyIdentifierConflictView = Readonly<{
  conflictId: string;
  kind: MarketCompanyIdentifierKind;
  value: string;
  holder: MarketCompanyIdentifierConflictCompany;
  claimant: MarketCompanyIdentifierConflictCompany;
  source: MarketCompanyIdentifierConflictSource;
  createdAt: Date;
  lockVersion: number;
}>;

// ---------------------------------------------------------------------------
// Ports
// ---------------------------------------------------------------------------

export type RequestMarketCompanyTrackingPortCommand = Readonly<{
  /** Trimmed, 1 to 300 characters, or null. */
  name: string | null;
  /** The exact normalised host, or null. */
  domain: string | null;
  idempotencyKey: string;
  correlationId: string;
}>;

export type RequestMarketCompanyTrackingResult =
  | Readonly<{
      outcome: Extract<
        MarketCompanyTrackingRequestOutcome,
        "queued" | "tracked" | "already_tracked"
      >;
      requestId: string;
      /** The company the request tracked, null while a lookup is still queued. */
      marketCompanyId: string | null;
      requestStatus: MarketTrackingRequestStatus;
      wasReplayed: boolean;
    }>
  | Readonly<{
      outcome: Extract<
        MarketCompanyTrackingRequestOutcome,
        "idempotency_conflict" | "invalid_request" | "actor_forbidden"
      >;
    }>;

export type UntrackMarketCompanyPortCommand = Readonly<{
  marketCompanyId: string;
  /** The lock version the Member read. */
  expectedLockVersion: number;
  idempotencyKey: string;
  correlationId: string;
}>;

export type UntrackMarketCompanyResult =
  | Readonly<{
      outcome: Extract<
        MarketCompanyUntrackOutcome,
        "untracked" | "unchanged" | "conflict" | "idempotency_conflict"
      >;
      lockVersion: number;
      wasReplayed: boolean;
    }>
  | Readonly<{
      outcome: Extract<
        MarketCompanyUntrackOutcome,
        "not_found" | "invalid_request" | "actor_forbidden"
      >;
    }>;

export type LoadMarketTrackingRequestResult =
  | Readonly<{ outcome: "loaded"; request: MarketTrackingRequestView }>
  | Readonly<{ outcome: "not_found" | "actor_forbidden" }>;

export type LoadMarketCompanyIdentifierConflictsResult =
  | Readonly<{
      outcome: "loaded";
      /** Open conflicts, oldest first, at most 200. */
      conflicts: readonly MarketCompanyIdentifierConflictView[];
      /** More than the listed conflicts are open. */
      truncated: boolean;
    }>
  | Readonly<{ outcome: "actor_forbidden" }>;

export type ResolveMarketCompanyIdentifierConflictPortCommand = Readonly<{
  conflictId: string;
  resolution: MarketCompanyIdentifierConflictResolution;
  /** The conflict's lock version the Member read. */
  expectedLockVersion: number;
  correlationId: string;
}>;

export type ResolveMarketCompanyIdentifierConflictResult =
  | Readonly<{
      outcome: Extract<
        MarketCompanyConflictResolveOutcome,
        "resolved" | "unchanged" | "stale" | "conflict"
      >;
      lockVersion: number;
    }>
  | Readonly<{
      outcome: Extract<
        MarketCompanyConflictResolveOutcome,
        "not_found" | "invalid_request" | "actor_forbidden"
      >;
    }>;

/** What the web runtime calls for an active Member. */
export interface MarketCompanyTrackingWebPort {
  requestMarketCompanyTracking: (
    actor: TalentIntelligenceActor,
    command: RequestMarketCompanyTrackingPortCommand,
  ) => Promise<RequestMarketCompanyTrackingResult>;
  untrackMarketCompany: (
    actor: TalentIntelligenceActor,
    command: UntrackMarketCompanyPortCommand,
  ) => Promise<UntrackMarketCompanyResult>;
  loadMarketTrackingRequest: (
    actor: TalentIntelligenceActor,
    requestId: string,
  ) => Promise<LoadMarketTrackingRequestResult>;
  loadMarketCompanyIdentifierConflicts: (
    actor: TalentIntelligenceActor,
  ) => Promise<LoadMarketCompanyIdentifierConflictsResult>;
  resolveMarketCompanyIdentifierConflict: (
    actor: TalentIntelligenceActor,
    command: ResolveMarketCompanyIdentifierConflictPortCommand,
  ) => Promise<ResolveMarketCompanyIdentifierConflictResult>;
}

export type RequestMarketCompanyPeerTrackingPortCommand = Readonly<{
  /** 1 to 195 characters, kept for all time: a retry of the same request sends the same key. */
  idempotencyKey: string;
  name: string;
  domain: string | null;
  crustCompanyId: string | null;
  correlationId: string;
}>;

export type RequestMarketCompanyPeerTrackingResult =
  | Readonly<{
      outcome: Extract<
        MarketCompanyPeerTrackingOutcome,
        "queued" | "tracked" | "conflict"
      >;
      requestId: string;
      marketCompanyId: string | null;
      wasReplayed: boolean;
    }>
  | Readonly<{
      outcome: Extract<
        MarketCompanyPeerTrackingOutcome,
        "limit_reached" | "idempotency_conflict" | "invalid_request"
      >;
    }>;

export type FindMarketCompanyByIdentifierResult =
  | Readonly<{
      outcome: "found";
      marketCompanyId: string;
      exaCompanyId: string;
      trackingStatus: "tracked" | "dormant";
    }>
  | Readonly<{ outcome: "not_found" | "invalid_request" }>;

export type ClaimMarketTrackingRequestPortResult =
  | Readonly<{
      outcome: "claimed";
      claimToken: string;
      leaseExpiresAt: string;
      requestId: string;
      entryReason: MarketTrackingRequestEntryReason;
      /** The request's name, or its domain when it has none. Never leaves the step. */
      name: string;
      /** Never leaves the step. */
      domain: string | null;
      /** The company text sent to Exa, at most 200 characters. Never leaves the step. */
      queryText: string;
      /** The request has been reserved twice already: this round is its last. */
      finalAttempt: boolean;
    }>
  | Readonly<{ outcome: "busy"; retryAt: string }>
  | Readonly<{ outcome: "stale" | "not_found" | "interrupted" }>;

export type BeginMarketTrackingLookupCommand = Readonly<{
  jobRunId: string;
  claimToken: string;
  skipReason: "query_refused" | null;
}>;

export type BeginMarketTrackingLookupPortResult =
  | Readonly<{ outcome: "admitted"; requestId: string }>
  | Readonly<{ outcome: Exclude<MarketTrackingBeginOutcome, "admitted"> }>;

export type RecordMarketTrackingLookupCommand = Readonly<{
  jobRunId: string;
  claimToken: string;
  /** What one lookup cost and returned, without the stage facts a target list keeps. */
  record: Omit<AutonomousSourcingLookupRecord, "facts">;
  /** This is the last round: a call that never reached Exa ends the request instead of releasing it. */
  finalRound: boolean;
}>;

export type RecordMarketTrackingLookupPortResult = Readonly<{
  outcome: MarketTrackingRecordOutcome;
  requestStatus: MarketTrackingRequestStatus | null;
  marketCompanyId: string | null;
}>;

export type FailMarketTrackingRequestCommand = Readonly<{
  jobRunId: string;
  claimToken: string;
  /** Null exactly when `release` is true. */
  resultCode: MarketTrackingFailResultCode | null;
  release: boolean;
}>;

export type DeadLetterMarketTrackingRequestPortResult =
  | Readonly<{
      outcome: Exclude<MarketTrackingDeadLetterOutcome, "busy">;
    }>
  | Readonly<{ outcome: "busy"; retryAt: string }>;

/** What the worker runtime calls. */
export interface MarketCompanyTrackingWorkerPort {
  requestMarketCompanyPeerTracking: (
    command: RequestMarketCompanyPeerTrackingPortCommand,
  ) => Promise<RequestMarketCompanyPeerTrackingResult>;
  findMarketCompanyByIdentifier: (
    kind: MarketCompanyIdentifierKind,
    value: string,
  ) => Promise<FindMarketCompanyByIdentifierResult>;
  claimMarketTrackingRequest: (
    jobRunId: string,
  ) => Promise<ClaimMarketTrackingRequestPortResult>;
  beginMarketTrackingLookup: (
    command: BeginMarketTrackingLookupCommand,
  ) => Promise<BeginMarketTrackingLookupPortResult>;
  /** The record is not fenced by the claim: the provider was paid either way. */
  recordMarketTrackingLookup: (
    command: RecordMarketTrackingLookupCommand,
  ) => Promise<RecordMarketTrackingLookupPortResult>;
  failMarketTrackingRequest: (
    command: FailMarketTrackingRequestCommand,
  ) => Promise<Readonly<{ outcome: MarketTrackingFailOutcome }>>;
  deadLetterMarketTrackingRequest: (
    jobRunId: string,
  ) => Promise<DeadLetterMarketTrackingRequestPortResult>;
}

// ---------------------------------------------------------------------------
// The Member's and the job's commands
// ---------------------------------------------------------------------------

const invalid = Object.freeze({ outcome: "invalid_request" as const });
const maximumPeerKeyLength = 195;
const maximumLockVersion = Number.MAX_SAFE_INTEGER;

function isActor(actor: TalentIntelligenceActor): boolean {
  return isUuid(actor.actorMemberId) && isUuid(actor.actorAuthUserId);
}

/** A trimmed text of 1 to 300 characters, an empty one as null, or `invalid` for an overlong one. */
function companyName(value: string | null): string | null | "invalid" {
  if (value === null) return null;
  const trimmed = value.trim();
  if (trimmed === "") return null;
  return Array.from(trimmed).length > marketTrackingRequestNameMaximum
    ? "invalid"
    : trimmed;
}

/** The exact normalised host of a domain or website, an empty one as null, or `invalid`. */
function companyDomain(value: string | null): string | null | "invalid" {
  if (value === null || value.trim() === "") return null;
  return normalizeMarketCompanyDomain(value) ?? "invalid";
}

function isLockVersion(value: number): boolean {
  return (
    Number.isSafeInteger(value) && value >= 0 && value <= maximumLockVersion
  );
}

/**
 * A Member asks to track a company by name or domain. The name is trimmed and the domain reduced to its
 * exact host before the door sees them, so a request the door would refuse is refused here: an overlong
 * name, a domain that names no employer, and a request with neither. The door answers from stored
 * identifiers when it can, and otherwise queues the one lookup.
 */
export async function requestMarketCompanyTracking(
  port: Pick<MarketCompanyTrackingWebPort, "requestMarketCompanyTracking">,
  actor: TalentIntelligenceActor,
  command: Readonly<{
    name: string | null;
    domain: string | null;
    idempotencyKey: string;
    correlationId: string;
  }>,
): Promise<RequestMarketCompanyTrackingResult> {
  const name = companyName(command.name);
  const domain = companyDomain(command.domain);
  if (
    !isActor(actor) ||
    name === "invalid" ||
    domain === "invalid" ||
    (name === null && domain === null) ||
    !isUuid(command.idempotencyKey) ||
    !isUuid(command.correlationId)
  ) {
    return invalid;
  }
  return port.requestMarketCompanyTracking(actor, {
    correlationId: command.correlationId,
    domain,
    idempotencyKey: command.idempotencyKey,
    name,
  });
}

/**
 * A job asks for a peer company: the name is required and the Crustdata id, when the job has one, is
 * checked against the shape the backfill stores. The daily limit is the database's.
 */
export async function requestMarketCompanyPeerTracking(
  port: Pick<
    MarketCompanyTrackingWorkerPort,
    "requestMarketCompanyPeerTracking"
  >,
  command: Readonly<{
    idempotencyKey: string;
    name: string;
    domain: string | null;
    crustCompanyId: string | null;
    correlationId: string;
  }>,
): Promise<RequestMarketCompanyPeerTrackingResult> {
  const name = companyName(command.name);
  const domain = companyDomain(command.domain);
  if (
    name === "invalid" ||
    name === null ||
    domain === "invalid" ||
    command.idempotencyKey.length < 1 ||
    command.idempotencyKey.length > maximumPeerKeyLength ||
    (command.crustCompanyId !== null &&
      !isCrustCompanyId(command.crustCompanyId)) ||
    !isUuid(command.correlationId)
  ) {
    return invalid;
  }
  return port.requestMarketCompanyPeerTracking({
    correlationId: command.correlationId,
    crustCompanyId: command.crustCompanyId,
    domain,
    idempotencyKey: command.idempotencyKey,
    name,
  });
}

/** A Member stops a company's direct tracking, against the lock version they read. */
export async function untrackMarketCompany(
  port: Pick<MarketCompanyTrackingWebPort, "untrackMarketCompany">,
  actor: TalentIntelligenceActor,
  command: UntrackMarketCompanyPortCommand,
): Promise<UntrackMarketCompanyResult> {
  if (
    !isActor(actor) ||
    !isUuid(command.marketCompanyId) ||
    !isLockVersion(command.expectedLockVersion) ||
    !isUuid(command.idempotencyKey) ||
    !isUuid(command.correlationId)
  ) {
    return invalid;
  }
  return port.untrackMarketCompany(actor, command);
}

export async function loadMarketTrackingRequest(
  port: Pick<MarketCompanyTrackingWebPort, "loadMarketTrackingRequest">,
  actor: TalentIntelligenceActor,
  requestId: string,
): Promise<LoadMarketTrackingRequestResult | typeof invalid> {
  if (!isActor(actor) || !isUuid(requestId)) return invalid;
  return port.loadMarketTrackingRequest(actor, requestId);
}

export async function loadMarketCompanyIdentifierConflicts(
  port: Pick<
    MarketCompanyTrackingWebPort,
    "loadMarketCompanyIdentifierConflicts"
  >,
  actor: TalentIntelligenceActor,
): Promise<LoadMarketCompanyIdentifierConflictsResult | typeof invalid> {
  if (!isActor(actor)) return invalid;
  return port.loadMarketCompanyIdentifierConflicts(actor);
}

/** A Member resolves an open conflict: keep the holder, or move the identifier to the claimant. */
export async function resolveMarketCompanyIdentifierConflict(
  port: Pick<
    MarketCompanyTrackingWebPort,
    "resolveMarketCompanyIdentifierConflict"
  >,
  actor: TalentIntelligenceActor,
  command: ResolveMarketCompanyIdentifierConflictPortCommand,
): Promise<ResolveMarketCompanyIdentifierConflictResult> {
  if (
    !isActor(actor) ||
    !isUuid(command.conflictId) ||
    !(marketCompanyIdentifierConflictResolutions as readonly string[]).includes(
      command.resolution,
    ) ||
    !isLockVersion(command.expectedLockVersion) ||
    !isUuid(command.correlationId)
  ) {
    return invalid;
  }
  return port.resolveMarketCompanyIdentifierConflict(actor, command);
}

/** The company an identifier belongs to, or none. A name is never an identifier kind. */
export async function findMarketCompanyByIdentifier(
  port: Pick<MarketCompanyTrackingWorkerPort, "findMarketCompanyByIdentifier">,
  kind: MarketCompanyIdentifierKind,
  value: string,
): Promise<FindMarketCompanyByIdentifierResult> {
  if (
    !(marketCompanyIdentifierKinds as readonly string[]).includes(kind) ||
    typeof value !== "string" ||
    value.trim() === ""
  ) {
    return invalid;
  }
  return port.findMarketCompanyByIdentifier(kind, value);
}

// ---------------------------------------------------------------------------
// The step
// ---------------------------------------------------------------------------

export type MarketTrackingRequestStepDependencies = Readonly<{
  doors: MarketCompanyTrackingWorkerPort;
  admission: SourcingChatExaAdmission;
  lookup: SourcingCompanyLookupPort;
  /**
   * False when the talent intelligence gate or the Exa key is missing: the request ends
   * `configuration_unavailable` before anything is reserved or sent. The begin door reserves the
   * lookup's price in SQL, so this flag, and not the reserve helper's gate, is what keeps a closed
   * gate from spending.
   */
  available: boolean;
  now?: () => Date;
  sleep?: (milliseconds: number) => Promise<void>;
}>;

export type MarketTrackingRequestStepResult = Readonly<{
  /**
   * `settled`: the job ended. `released`: the provider or the gate asked to wait and the job is
   * pending again, to be claimed after `retryAfterMs`. `busy`: another claim holds the lease until
   * `retryAt`. `interrupted`: the claim found a lookup a crash left behind, settled it and ended the
   * job.
   */
  outcome:
    "settled" | "released" | "busy" | "stale" | "not_found" | "interrupted";
  /** How the job ended, when this step knows it. */
  resultCode: MarketTrackingRequestResultCode | null;
  /** Whether this step sent one provider lookup. */
  lookupSent: boolean;
  retryAfterMs: number | null;
  /** When a busy lease ends. */
  retryAt: string | null;
  /** The market company the request tracked, an identifier, null when it tracked none. */
  marketCompanyId: string | null;
}>;

/** The step's whole budget, as a company confirmation's: the gate wait must end well before it. */
const stepBudgetMilliseconds = 200_000;
const yieldMarginMilliseconds = 35_000;
const minimumRetryMilliseconds = 5_000;
const maximumRetryMilliseconds = 900_000;
const defaultRetryMilliseconds = 5_000;

function stepResult(
  outcome: MarketTrackingRequestStepResult["outcome"],
  fields: Partial<Omit<MarketTrackingRequestStepResult, "outcome">> = {},
): MarketTrackingRequestStepResult {
  return Object.freeze({
    lookupSent: false,
    marketCompanyId: null,
    resultCode: null,
    retryAfterMs: null,
    retryAt: null,
    ...fields,
    outcome,
  });
}

/** How long the function sleeps before the next round: what Exa asked, from 5 s to 15 min. */
function boundedRetry(milliseconds: number | null): number {
  return Math.min(
    Math.max(
      milliseconds ?? defaultRetryMilliseconds,
      minimumRetryMilliseconds,
    ),
    maximumRetryMilliseconds,
  );
}

/**
 * The result code a recorded answer implies for its request, as the record door derives it. A call
 * that never reached Exa keeps the provider's refusal, rate limit or missing key as its code and
 * reads as unavailable for every other reason.
 */
export function marketTrackingResultCodeOf(
  record: Pick<AutonomousSourcingLookupRecord, "outcome" | "errorCode">,
): MarketTrackingRequestResultCode {
  switch (record.outcome) {
    case "resolved":
      return "confirmed";
    case "unresolved":
      return "not_matched";
    case "ambiguous":
      return "ambiguous";
    case "failed":
      return "provider_failed";
    case "not_sent":
      break;
  }
  switch (record.errorCode) {
    case "provider_rate_limited":
    case "provider_not_configured":
    case "provider_authentication_failed":
    case "provider_credits_exhausted":
    case "provider_not_entitled":
      return record.errorCode;
    default:
      return "provider_unavailable";
  }
}

/**
 * One round of one request's job. A job the gate or the key does not allow ends
 * `configuration_unavailable` before anything is reserved or sent, and the claim token never leaves
 * this step. A text that mentions a protected attribute is never sent. A busy shared gate hands the
 * job back, or ends it on the final round. A 429 or a retryable failure records what it cost (nothing)
 * and hands the job back for another round, unless this is the final round. Nothing here retries a
 * lookup: a record the database refuses throws, and the dispatching request it leaves is settled as
 * interrupted by the next claim instead of being sent again.
 */
export async function runMarketTrackingRequestStep(
  dependencies: MarketTrackingRequestStepDependencies,
  command: Readonly<{
    jobRunId: string;
    correlationId: string;
    finalRound: boolean;
  }>,
): Promise<MarketTrackingRequestStepResult> {
  const { doors } = dependencies;
  const now = dependencies.now ?? (() => new Date());
  const startedAt = now().getTime();

  const claim = await doors.claimMarketTrackingRequest(command.jobRunId);
  if (claim.outcome === "busy") {
    return stepResult("busy", { retryAt: claim.retryAt });
  }
  if (claim.outcome === "interrupted") {
    return stepResult("interrupted", { resultCode: "lookup_interrupted" });
  }
  if (claim.outcome !== "claimed") return stepResult(claim.outcome);

  const fail = async (
    failing: Readonly<{
      resultCode: MarketTrackingFailResultCode | null;
      release: boolean;
    }>,
    fields: Partial<Omit<MarketTrackingRequestStepResult, "outcome">> = {},
  ): Promise<MarketTrackingRequestStepResult> => {
    const failed = await doors.failMarketTrackingRequest({
      ...failing,
      claimToken: claim.claimToken,
      jobRunId: command.jobRunId,
    });
    if (
      failed.outcome === "invalid_request" ||
      failed.outcome === "not_found"
    ) {
      throw new Error("market_tracking_fail_refused");
    }
    if (failed.outcome === "stale") return stepResult("stale");
    return stepResult(failed.outcome === "released" ? "released" : "settled", {
      ...fields,
      resultCode: failing.resultCode,
    });
  };

  if (!dependencies.available) {
    return fail({ release: false, resultCode: "configuration_unavailable" });
  }

  const confirmation = await confirmAutonomousSourcingTargetCompany(
    {
      admission: dependencies.admission,
      lookup: dependencies.lookup,
      ...(dependencies.now === undefined ? {} : { now: dependencies.now }),
      ...(dependencies.sleep === undefined
        ? {}
        : { sleep: dependencies.sleep }),
    },
    {
      begin: async (skipReason) => {
        const begun = await doors.beginMarketTrackingLookup({
          claimToken: claim.claimToken,
          jobRunId: command.jobRunId,
          skipReason,
        });
        return begun.outcome === "admitted"
          ? { admitted: true as const, lookupId: begun.requestId }
          : { admitted: false as const, refusal: begun.outcome };
      },
      company: { domain: claim.domain, kind: "member", name: claim.name },
      correlationId: command.correlationId,
      latestWaitEnd: new Date(
        startedAt + stepBudgetMilliseconds - yieldMarginMilliseconds,
      ),
      queryText: claim.queryText,
    },
  );

  if (confirmation.kind === "query_refused") {
    return confirmation.refusal === "query_refused"
      ? stepResult("settled", { resultCode: "query_refused" })
      : stepResult("stale");
  }
  if (confirmation.kind === "gate_busy") {
    return command.finalRound
      ? fail({ release: false, resultCode: "gate_busy" })
      : fail(
          { release: true, resultCode: null },
          { retryAfterMs: boundedRetry(confirmation.retryAfterMs) },
        );
  }
  if (confirmation.kind === "gate_unavailable") {
    return fail({ release: false, resultCode: "gate_unavailable" });
  }
  if (confirmation.kind === "not_begun") {
    return confirmation.refusal === "cap_reached"
      ? stepResult("settled", { resultCode: "cap_reached" })
      : stepResult("stale");
  }

  const recorded = await doors.recordMarketTrackingLookup({
    claimToken: claim.claimToken,
    finalRound: command.finalRound || claim.finalAttempt,
    jobRunId: command.jobRunId,
    record: targetLookupFields(confirmation.record),
  });
  if (
    recorded.outcome === "invalid_request" ||
    recorded.outcome === "not_found"
  ) {
    // The provider may have been paid and the answer cannot be kept, so a retry must not look the
    // company up again: the request stays dispatching.
    throw new Error("market_tracking_record_refused");
  }
  if (recorded.outcome === "unchanged") {
    return stepResult("settled", { lookupSent: true });
  }
  if (recorded.outcome === "released") {
    return stepResult("released", {
      lookupSent: true,
      retryAfterMs: boundedRetry(confirmation.retryAfterMs),
    });
  }
  return stepResult("settled", {
    lookupSent: true,
    marketCompanyId: recorded.marketCompanyId,
    resultCode: marketTrackingResultCodeOf(confirmation.record),
  });
}

/**
 * The retries-exhausted state. An envelope that no longer parses is `not_found`: guessing at a record
 * id would dead-letter somebody else's job.
 */
export async function deadLetterMarketTrackingRequest(
  doors: Pick<
    MarketCompanyTrackingWorkerPort,
    "deadLetterMarketTrackingRequest"
  >,
  eventData: unknown,
): Promise<DeadLetterMarketTrackingRequestPortResult> {
  const original =
    marketCompanyTrackRequestedEnvelopeSchema.safeParse(eventData);
  if (!original.success) {
    return Object.freeze({ outcome: "not_found" as const });
  }
  return doors.deadLetterMarketTrackingRequest(original.data.recordId);
}
