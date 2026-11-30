/**
 * A role study samples who holds a Role's kind of job at companies like the client's and keeps counts. The
 * sampled profiles exist only inside `runRoleTalentStudyStep`: the step reads the provider's answer, counts
 * it through the domain and hands the doors counts; what it returns is ids, codes and counts. Nothing a
 * profile carries is stored, logged, returned or put in an event.
 *
 * A call that was paid for is always settled. An answer the step cannot count, or the doors cannot store,
 * is settled as a failure at what the provider reported; a step that dies between the call and its
 * settlement leaves the study sampling, and the next claim after 15 minutes settles it at its reserve and
 * never sends it again.
 */

import {
  buildRoleTalentStudyResult,
  decideRoleTalentComparisonSet,
  roleTalentEarlyJoinerQuestions,
  roleTalentEarlyJoinerVerdict,
  roleTalentStudyAccountStopCodes,
  roleTalentStudyPeerKeyPrefix,
  roleTalentStudySeniorityLabels,
  selectRoleTalentEligiblePeople,
  talentFunctionCrustdataLabels,
  type RoleTalentCompaniesRead,
  type RoleTalentEarlyJoinerVerdict,
  type RoleTalentFeeder,
  type RoleTalentSampleErrorCode,
  type RoleTalentSampleProfile,
  type RoleTalentStudyAnswer,
  type RoleTalentStudyBeginOutcome,
  type RoleTalentStudyClaimOutcome,
  type RoleTalentStudyCompaniesOutcome,
  type RoleTalentStudyCompleteOutcome,
  type RoleTalentStudyEndCode,
  type RoleTalentStudyEndOutcome,
  type RoleTalentStudyIndustrySource,
  type RoleTalentStudyMemberLoadOutcome,
  type RoleTalentStudyMemberRequestOutcome,
  type RoleTalentStudyPeersOutcome,
  type RoleTalentStudyQuality,
  type RoleTalentStudyRequestOutcome,
  type RoleTalentStudyRequestReason,
  type RoleTalentStudyResult,
  type RoleTalentStudyResultCode,
  type RoleTalentStudySettings,
  type RoleTalentStudySizeBasis,
  type RoleTalentStudyStatus,
  type RoleTalentStudyStopReason,
  type RoleTitleFamily,
  type TalentFunctionKey,
  type TalentRoleBriefMissingPart,
} from "@provena/domain";
import type { RoleBrainSeniorityLevel } from "@provena/domain";

import {
  answerMarketCompanyAsOfQuestions,
  type MarketCompanyAsOfWorkerPort,
} from "./company-as-of.ts";
import {
  requestMarketCompanyPeerTracking,
  type MarketCompanyTrackingWorkerPort,
} from "./company-tracking.ts";
import {
  loadTalentRoleBrief,
  loadTalentRoleBriefForMember,
  type TalentRoleBriefMemberPort,
  type TalentRoleBriefSource,
} from "./role-brief.ts";
import type { TalentIntelligenceActor } from "./spend.ts";

// ---------------------------------------------------------------------------
// The provider port
// ---------------------------------------------------------------------------

export type RoleTalentSampleCallContext = Readonly<{
  correlationId: string;
  deadline: Date;
}>;

/** What one search asks for: the companies, the function label, the seniority labels and the people. */
export type RoleTalentSampleRequest = Readonly<{
  crustCompanyIds: readonly string[];
  functionLabel: string;
  seniorityLabels: readonly string[];
  limit: number;
}>;

/**
 * How one paid call ended. `accepted` carries the profiles the adapter read, in memory only, with the rows
 * it could not read and the provider's total when it reported one. `not_sent` is a call that never left.
 * `refused` is an answer before any charge, `failed` an error that may have been charged, and `ambiguous` a
 * call that may have been charged and whose answer nobody could read.
 */
export type RoleTalentSampleOutcome =
  | Readonly<{
      outcome: "accepted";
      profiles: readonly RoleTalentSampleProfile[];
      /** Rows the provider returned that were not profiles the adapter could read. */
      droppedRows: number;
      poolEstimate: number | null;
      /** Null when Crustdata reported none. */
      creditsUsedMilli: number | null;
    }>
  | Readonly<{ outcome: "not_sent"; errorCode: RoleTalentSampleErrorCode }>
  | Readonly<{
      outcome: "refused";
      errorCode: RoleTalentSampleErrorCode;
      retryAfterMs: number | null;
    }>
  | Readonly<{
      outcome: "failed";
      errorCode: RoleTalentSampleErrorCode;
      creditsUsedMilli: number | null;
    }>
  | Readonly<{
      outcome: "ambiguous";
      errorCode: "provider_timeout" | "provider_unavailable";
      creditsUsedMilli: number | null;
    }>;

export interface RoleTalentSampleProviderPort {
  /** Exactly one search of one page. */
  readonly sample: (
    request: RoleTalentSampleRequest,
    context: RoleTalentSampleCallContext,
  ) => Promise<RoleTalentSampleOutcome>;
}

// ---------------------------------------------------------------------------
// What the doors answer
// ---------------------------------------------------------------------------

export type RequestRoleTalentStudyPortResult =
  | Readonly<{
      outcome: Extract<
        RoleTalentStudyRequestOutcome,
        "requested" | "already_active" | "already_current" | "recently_failed"
      >;
      studyId: string;
      /** Set for requested. */
      reason: RoleTalentStudyRequestReason | null;
    }>
  | Readonly<{
      outcome: Extract<
        RoleTalentStudyRequestOutcome,
        "role_not_found" | "idempotency_conflict" | "invalid_request"
      >;
    }>;

export type RequestRoleTalentStudyForMemberPortResult =
  | Readonly<{
      outcome: Extract<
        RoleTalentStudyMemberRequestOutcome,
        "requested" | "already_active" | "already_current"
      >;
      studyId: string;
      reason: RoleTalentStudyRequestReason | null;
    }>
  | Readonly<{
      outcome: Extract<
        RoleTalentStudyMemberRequestOutcome,
        | "role_not_found"
        | "idempotency_conflict"
        | "invalid_request"
        | "actor_forbidden"
      >;
    }>;

export type WalkRoleTalentStudyRolesPortResult =
  | Readonly<{
      outcome: "listed";
      roleIds: readonly string[];
      scannedCount: number;
      finished: boolean;
    }>
  | Readonly<{ outcome: "busy" }>
  | Readonly<{ outcome: "invalid_request" }>;

export type ClaimRoleTalentStudyPortResult =
  | Readonly<{
      outcome: Extract<RoleTalentStudyClaimOutcome, "claimed">;
      interruptedCount: number;
      studyId: string;
      roleId: string;
      briefFingerprint: string;
      settings: RoleTalentStudySettings;
      policyVersion: number;
    }>
  | Readonly<{
      outcome: Extract<
        RoleTalentStudyClaimOutcome,
        "empty" | "busy" | "not_due" | "not_found"
      >;
      interruptedCount: number;
    }>
  | Readonly<{
      outcome: Extract<RoleTalentStudyClaimOutcome, "invalid_request">;
    }>;

export type ReadRoleTalentStudyCompaniesPortResult =
  | Readonly<{
      outcome: Extract<RoleTalentStudyCompaniesOutcome, "read">;
      companies: RoleTalentCompaniesRead;
    }>
  | Readonly<{
      outcome: Extract<RoleTalentStudyCompaniesOutcome, "not_found">;
    }>
  | Readonly<{
      outcome: Extract<RoleTalentStudyCompaniesOutcome, "invalid_request">;
    }>
  /**
   * Not a door outcome: the door answered, and what it returned for this study cannot be used, for
   * example a company the adapter refuses to read. The same answer would come back on every try.
   */
  | Readonly<{ outcome: "unreadable" }>;

export type BeginRoleTalentStudyCommand = Readonly<{
  studyId: string;
  briefFingerprint: string;
  comparison: Readonly<{
    marketCompanyIds: readonly string[];
    widened: boolean;
    candidatesTruncated: boolean;
    sizeBasis: RoleTalentStudySizeBasis;
    industrySource: RoleTalentStudyIndustrySource;
    clientHeadcount: number | null;
  }>;
  functionKey: Exclude<TalentFunctionKey, "other">;
  seniorityMin: RoleBrainSeniorityLevel;
  seniorityMax: RoleBrainSeniorityLevel;
}>;

export type BeginRoleTalentStudyPortResult =
  | Readonly<{
      outcome: Extract<RoleTalentStudyBeginOutcome, "admitted">;
      crustCompanyIds: readonly string[];
      sampleLimit: number;
      /** The settings of the policy version the study now runs under. */
      settings: RoleTalentStudySettings;
    }>
  | Readonly<{
      outcome: Extract<RoleTalentStudyBeginOutcome, "waiting">;
      nextEligibleAt: Date;
    }>
  | Readonly<{
      outcome: Extract<
        RoleTalentStudyBeginOutcome,
        | "daily_limit_reached"
        | "cap_reached"
        | "not_eligible"
        | "brief_changed"
        | "not_found"
        | "invalid_request"
      >;
    }>;

export type EndRoleTalentStudyPortResult = Readonly<{
  outcome: RoleTalentStudyEndOutcome;
}>;

/** The counts a sampled answer is stored as: exactly what the complete door reads, and no person. */
export type RoleTalentStudyResultPayload = Readonly<
  Pick<
    RoleTalentStudyResult,
    | "droppedCount"
    | "feeders"
    | "feedersOmitted"
    | "medianRoleTenureMonths"
    | "poolEstimate"
    | "roleTenureSampleSize"
    | "sampleSize"
    | "providerRowCount"
    | "titles"
    | "titlesOmitted"
  >
>;

export type CompleteRoleTalentStudyCommand = Readonly<{ studyId: string }> &
  (
    | Readonly<{
        answer: Extract<RoleTalentStudyAnswer, "sampled">;
        creditsUsedMilli: number | null;
        result: RoleTalentStudyResultPayload;
      }>
    | Readonly<{
        answer: Extract<RoleTalentStudyAnswer, "failed">;
        creditsUsedMilli: number | null;
        errorCode: RoleTalentSampleErrorCode;
      }>
    | Readonly<{
        answer: Extract<RoleTalentStudyAnswer, "ambiguous">;
        creditsUsedMilli: number | null;
        errorCode: "provider_timeout" | "provider_unavailable";
      }>
    | Readonly<{
        answer: Extract<RoleTalentStudyAnswer, "refused">;
        errorCode: RoleTalentSampleErrorCode;
        retryAfterMs: number | null;
      }>
    | Readonly<{
        answer: Extract<RoleTalentStudyAnswer, "not_sent">;
        errorCode: RoleTalentSampleErrorCode | null;
      }>
  );

export type CompleteRoleTalentStudyPortResult = Readonly<{
  outcome: RoleTalentStudyCompleteOutcome;
  /** Set for recorded and unchanged: where the study stands. */
  status: RoleTalentStudyStatus | null;
  /** Set when the study failed. */
  resultCode: RoleTalentStudyResultCode | null;
}>;

export type RoleTalentStudyPeer = Readonly<{
  providerCompanyId: string;
  companyName: string;
}>;

export type ReadRoleTalentStudyFeederPeersPortResult =
  | Readonly<{
      outcome: Extract<RoleTalentStudyPeersOutcome, "read">;
      peers: readonly RoleTalentStudyPeer[];
    }>
  | Readonly<{
      outcome: Extract<
        RoleTalentStudyPeersOutcome,
        "not_ready" | "not_found" | "invalid_request"
      >;
    }>;

/** A feeder as a reader sees it, at or above the policy's feeder minimum. */
export type RoleTalentStudyFeederView = Readonly<
  Omit<RoleTalentFeeder, "employerKey"> & { marketCompanyId: string | null }
>;

/** A settled study as a reader sees it. */
export type RoleTalentStudyView = Readonly<{
  studyId: string;
  roleId: string;
  quality: RoleTalentStudyQuality;
  briefFingerprint: string;
  ranAt: Date;
  widened: boolean;
  sizeBasis: RoleTalentStudySizeBasis;
  industrySource: RoleTalentStudyIndustrySource;
  comparisonCompanyCount: number;
  sampleSize: number;
  poolEstimate: number | null;
  medianRoleTenureMonths: number | null;
  roleTenureSampleSize: number;
  feeders: readonly RoleTalentStudyFeederView[];
  hiddenFeederCount: number;
  titles: readonly RoleTitleFamily[];
}>;

export type RoleTalentStudyActiveView = Readonly<{
  studyId: string;
  status: Extract<RoleTalentStudyStatus, "queued" | "sampling">;
  requestedAt: Date;
}>;

export type LoadRoleTalentStudyPortResult =
  | Readonly<{
      outcome: "loaded";
      study: RoleTalentStudyView | null;
      active: RoleTalentStudyActiveView | null;
    }>
  | Readonly<{
      outcome: Exclude<RoleTalentStudyMemberLoadOutcome, "loaded">;
    }>;

/** What the worker runtime calls. */
export interface RoleTalentStudyWorkerPort {
  requestRoleTalentStudy: (
    command: Readonly<{
      roleId: string;
      briefFingerprint: string;
      idempotencyKey: string;
      correlationId: string;
    }>,
  ) => Promise<RequestRoleTalentStudyPortResult>;
  walkRoleTalentStudyRoles: (
    command: Readonly<{ scanLimit: number }>,
  ) => Promise<WalkRoleTalentStudyRolesPortResult>;
  claimRoleTalentStudy: (
    command: Readonly<{
      studyId: string | null;
      excludedStudyIds: readonly string[];
    }>,
  ) => Promise<ClaimRoleTalentStudyPortResult>;
  readRoleTalentStudyCompanies: (
    command: Readonly<{
      studyId: string;
      clientDomain: string | null;
      namedTexts: readonly string[];
    }>,
  ) => Promise<ReadRoleTalentStudyCompaniesPortResult>;
  beginRoleTalentStudy: (
    command: BeginRoleTalentStudyCommand,
  ) => Promise<BeginRoleTalentStudyPortResult>;
  endRoleTalentStudy: (
    command: Readonly<{ studyId: string; resultCode: RoleTalentStudyEndCode }>,
  ) => Promise<EndRoleTalentStudyPortResult>;
  completeRoleTalentStudy: (
    command: CompleteRoleTalentStudyCommand,
  ) => Promise<CompleteRoleTalentStudyPortResult>;
  readRoleTalentStudyFeederPeers: (
    command: Readonly<{ studyId: string; limit: number }>,
  ) => Promise<ReadRoleTalentStudyFeederPeersPortResult>;
  loadRoleTalentStudy: (
    command: Readonly<{ roleId: string }>,
  ) => Promise<LoadRoleTalentStudyPortResult>;
}

/** What the web runtime calls. */
export interface RoleTalentStudyMemberPort {
  requestRoleTalentStudyForMember: (
    command: TalentIntelligenceActor &
      Readonly<{
        roleId: string;
        briefFingerprint: string;
        idempotencyKey: string;
        correlationId: string;
      }>,
  ) => Promise<RequestRoleTalentStudyForMemberPortResult>;
  loadRoleTalentStudyForMember: (
    command: TalentIntelligenceActor & Readonly<{ roleId: string }>,
  ) => Promise<LoadRoleTalentStudyPortResult>;
}

// ---------------------------------------------------------------------------
// The Member's requests and reads
// ---------------------------------------------------------------------------

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

function isUuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}

const memberKeyMaximum = 128;

export type RequestRoleTalentStudyForMemberResult =
  | RequestRoleTalentStudyForMemberPortResult
  | Readonly<{
      outcome: "brief_not_ready";
      missing: readonly TalentRoleBriefMissingPart[];
    }>
  | Readonly<{ outcome: "function_not_sampleable" }>;

/**
 * A Member asks for a study of a Role. The brief is read first: a Role whose brief is not ready, or whose
 * function has no provider label, is answered without a door call, because the study could not be run. The
 * fingerprint of the brief just read is what the door records the request for.
 */
export async function requestRoleTalentStudyForMember(
  port: Pick<TalentRoleBriefMemberPort, "readTalentRoleBriefInputsForMember"> &
    Pick<RoleTalentStudyMemberPort, "requestRoleTalentStudyForMember">,
  actor: TalentIntelligenceActor,
  command: Readonly<{
    roleId: string;
    idempotencyKey: string;
    correlationId: string;
  }>,
): Promise<RequestRoleTalentStudyForMemberResult> {
  if (
    !isUuid(command.roleId) ||
    !isUuid(command.correlationId) ||
    command.idempotencyKey.length < 1 ||
    [...command.idempotencyKey].length > memberKeyMaximum
  ) {
    return Object.freeze({ outcome: "invalid_request" as const });
  }
  const brief = await loadTalentRoleBriefForMember(port, actor, command.roleId);
  if (brief.outcome === "ready") {
    if (brief.brief.function.key === "other") {
      return Object.freeze({ outcome: "function_not_sampleable" as const });
    }
    return port.requestRoleTalentStudyForMember({
      ...actor,
      briefFingerprint: brief.brief.fingerprint,
      correlationId: command.correlationId,
      idempotencyKey: command.idempotencyKey,
      roleId: command.roleId,
    });
  }
  if (brief.outcome === "not_ready") {
    return Object.freeze({
      missing: brief.missing,
      outcome: "brief_not_ready" as const,
    });
  }
  return Object.freeze({ outcome: brief.outcome });
}

export type RoleTalentStudyRead = Readonly<{
  study: RoleTalentStudyView | null;
  active: RoleTalentStudyActiveView | null;
  /**
   * Whether the study answers for the brief as it is now: true when its fingerprint is the brief's, false
   * when the brief has changed since, null when there is no study or the brief is not ready.
   */
  currentForBrief: boolean | null;
}>;

export type LoadRoleTalentStudyResult =
  | (Readonly<{ outcome: "loaded" }> & RoleTalentStudyRead)
  | Readonly<{ outcome: "role_not_found" | "actor_forbidden" }>;

function currentFor(
  study: RoleTalentStudyView | null,
  brief: Awaited<ReturnType<typeof loadTalentRoleBrief>>,
): boolean | null {
  if (study === null || brief.outcome !== "ready") return null;
  return study.briefFingerprint === brief.brief.fingerprint;
}

/** The latest usable study of a Role for the worker, with whether it answers for the brief as it is now. */
export async function loadRoleTalentStudy(
  port: Pick<RoleTalentStudyWorkerPort, "loadRoleTalentStudy">,
  briefSource: TalentRoleBriefSource,
  roleId: string,
): Promise<LoadRoleTalentStudyResult> {
  if (!isUuid(roleId)) return Object.freeze({ outcome: "role_not_found" });
  const read = await port.loadRoleTalentStudy({ roleId });
  if (read.outcome !== "loaded") {
    return Object.freeze({ outcome: "role_not_found" as const });
  }
  const brief =
    read.study === null
      ? ({ outcome: "role_not_found" } as const)
      : await loadTalentRoleBrief(briefSource, roleId);
  return Object.freeze({
    active: read.active,
    currentForBrief: currentFor(read.study, brief),
    outcome: "loaded" as const,
    study: read.study,
  });
}

/** The same for an active Member. */
export async function loadRoleTalentStudyForMember(
  port: Pick<TalentRoleBriefMemberPort, "readTalentRoleBriefInputsForMember"> &
    Pick<RoleTalentStudyMemberPort, "loadRoleTalentStudyForMember">,
  actor: TalentIntelligenceActor,
  roleId: string,
): Promise<LoadRoleTalentStudyResult> {
  if (!isUuid(roleId)) return Object.freeze({ outcome: "role_not_found" });
  const read = await port.loadRoleTalentStudyForMember({ ...actor, roleId });
  if (read.outcome !== "loaded") {
    return Object.freeze({ outcome: read.outcome });
  }
  let currentForBrief: boolean | null = null;
  if (read.study !== null) {
    const brief = await loadTalentRoleBriefForMember(port, actor, roleId);
    if (brief.outcome === "ready") {
      currentForBrief = read.study.briefFingerprint === brief.brief.fingerprint;
    }
  }
  return Object.freeze({
    active: read.active,
    currentForBrief,
    outcome: "loaded" as const,
    study: read.study,
  });
}

// ---------------------------------------------------------------------------
// The sweep: which Roles need a study
// ---------------------------------------------------------------------------

export const roleTalentStudySweepWindow = 100;

export type RoleTalentStudySweepCounts = Readonly<{
  scanned: number;
  listed: number;
  notReady: number;
  otherFunction: number;
  requested: number;
  alreadyActive: number;
  alreadyCurrent: number;
  recentlyFailed: number;
  roleNotFound: number;
  refused: number;
}>;

export type RoleTalentStudySweepResult = Readonly<{
  /** `busy`: another run holds the walk. `lapEnded`: the walk reached the last Role and starts again next time. */
  outcome: "walked" | "busy";
  lapEnded: boolean;
  counts: RoleTalentStudySweepCounts;
}>;

const emptySweepCounts: RoleTalentStudySweepCounts = Object.freeze({
  alreadyActive: 0,
  alreadyCurrent: 0,
  listed: 0,
  notReady: 0,
  otherFunction: 0,
  recentlyFailed: 0,
  refused: 0,
  requested: 0,
  roleNotFound: 0,
  scanned: 0,
});

/**
 * Reads the next window of Roles from the walk the database keeps and asks for a study of each active Role
 * whose brief is ready and whose function has a provider label. The door decides whether the Role needs one:
 * a Role with an active study, a current one or a recent failure is answered, not studied again. The key is
 * the Role, the brief's fingerprint and the UTC day, so a day's repeats are one request.
 */
export async function requestDueRoleTalentStudies(
  dependencies: Readonly<{
    doors: Pick<
      RoleTalentStudyWorkerPort,
      "requestRoleTalentStudy" | "walkRoleTalentStudyRoles"
    >;
    briefSource: TalentRoleBriefSource;
    now?: () => Date;
  }>,
  command: Readonly<{ correlationId: string }>,
): Promise<RoleTalentStudySweepResult> {
  const now = dependencies.now ?? (() => new Date());
  const walked = await dependencies.doors.walkRoleTalentStudyRoles({
    scanLimit: roleTalentStudySweepWindow,
  });
  if (walked.outcome === "busy") {
    return Object.freeze({
      counts: emptySweepCounts,
      lapEnded: false,
      outcome: "busy" as const,
    });
  }
  if (walked.outcome === "invalid_request") {
    throw new Error("role_talent_study_walk_refused");
  }
  const counts = { ...emptySweepCounts };
  counts.scanned = walked.scannedCount;
  counts.listed = walked.roleIds.length;
  const day = now().toISOString().slice(0, 10);
  for (const roleId of walked.roleIds) {
    const brief = await loadTalentRoleBrief(dependencies.briefSource, roleId);
    if (brief.outcome === "role_not_found") {
      counts.roleNotFound += 1;
      continue;
    }
    if (brief.outcome === "not_ready") {
      counts.notReady += 1;
      continue;
    }
    if (brief.brief.function.key === "other") {
      counts.otherFunction += 1;
      continue;
    }
    const requested = await dependencies.doors.requestRoleTalentStudy({
      briefFingerprint: brief.brief.fingerprint,
      correlationId: command.correlationId,
      idempotencyKey: `${roleId}:${brief.brief.fingerprint}:${day}`,
      roleId,
    });
    switch (requested.outcome) {
      case "requested":
        counts.requested += 1;
        break;
      case "already_active":
        counts.alreadyActive += 1;
        break;
      case "already_current":
        counts.alreadyCurrent += 1;
        break;
      case "recently_failed":
        counts.recentlyFailed += 1;
        break;
      case "role_not_found":
        counts.roleNotFound += 1;
        break;
      case "idempotency_conflict":
      case "invalid_request":
        counts.refused += 1;
        break;
    }
  }
  return Object.freeze({
    counts: Object.freeze(counts),
    lapEnded: walked.finished,
    outcome: "walked" as const,
  });
}

// ---------------------------------------------------------------------------
// One study
// ---------------------------------------------------------------------------

export type RoleTalentStudyStepDependencies = Readonly<{
  doors: Pick<
    RoleTalentStudyWorkerPort,
    | "beginRoleTalentStudy"
    | "claimRoleTalentStudy"
    | "completeRoleTalentStudy"
    | "endRoleTalentStudy"
    | "readRoleTalentStudyCompanies"
  >;
  briefSource: TalentRoleBriefSource;
  provider: RoleTalentSampleProviderPort;
  asOf: MarketCompanyAsOfWorkerPort;
  now?: () => Date;
}>;

export type RoleTalentStudyStepCounts = Readonly<{
  sampleSize: number;
  droppedCount: number;
  feeders: number;
  titles: number;
  comparisonCompanies: number;
  widened: boolean;
  /** People whose early joiner answer was asked for, and how many the as of door answered yes or no. */
  earlyJoinerAsked: number;
  earlyJoinerKnown: number;
}>;

export type RoleTalentStudyStepResult = Readonly<{
  /**
   * `ran`: the study was begun and its call settled, whatever it found. `ended`: it could not be sampled and
   * ended with no spend. `sleep`: the account's Crustdata pacing wants a wait until `sleepUntil`, then the
   * step again. `stopped`: the run ends with `stopReason`. `skipped`: the study was not there to begin.
   * `empty`, `busy`, `not_due` and `not_found`: the claim named nothing to run.
   */
  outcome:
    | "ran"
    | "ended"
    | "sleep"
    | "stopped"
    | "skipped"
    | "empty"
    | "busy"
    | "not_due"
    | "not_found";
  studyId: string | null;
  /** The Role the study belongs to, an id only; null before a claim. */
  roleId: string | null;
  /** Where the study stands after the step: completed, thin, failed, or queued when it was released. */
  status: Extract<
    RoleTalentStudyStatus,
    "completed" | "thin" | "failed" | "queued"
  > | null;
  resultCode: RoleTalentStudyResultCode | null;
  sleepUntil: string | null;
  stopReason: RoleTalentStudyStopReason | null;
  /** The setting that says how many feeders to ask to be tracked, from the claim. Null before a claim. */
  peerTrackingCount: number | null;
  interrupted: number;
  counts: RoleTalentStudyStepCounts | null;
}>;

const callDeadlineMilliseconds = 30_000;
const retryAfterMaximumMilliseconds = 86_400_000;
const namedTextMaximum = 50;
const namedTextLengthMaximum = 300;

const accountStopCodes: ReadonlySet<string> = new Set(
  roleTalentStudyAccountStopCodes,
);

function accountStopReason(
  errorCode: RoleTalentSampleErrorCode | null,
): RoleTalentStudyStopReason | null {
  return errorCode !== null && accountStopCodes.has(errorCode)
    ? (errorCode as RoleTalentStudyStopReason)
    : null;
}

/** The first day of the month `at` falls in, UTC. */
function figuresAsOf(at: Date): string {
  return `${at.toISOString().slice(0, 7)}-01`;
}

/** The texts of the brief's target companies the door can take, in the brief's order. */
function namedTextsOf(
  items: readonly Readonly<{ text: string }>[],
): readonly string[] {
  const texts: string[] = [];
  for (const item of items) {
    const text = item.text.trim();
    if (text === "" || [...text].length > namedTextLengthMaximum) continue;
    texts.push(text);
    if (texts.length >= namedTextMaximum) break;
  }
  return texts;
}

const emptyResult = (
  outcome: RoleTalentStudyStepResult["outcome"],
  fields: Partial<Omit<RoleTalentStudyStepResult, "outcome">> = {},
): RoleTalentStudyStepResult =>
  Object.freeze({
    counts: null,
    interrupted: 0,
    peerTrackingCount: null,
    resultCode: null,
    roleId: null,
    sleepUntil: null,
    status: null,
    stopReason: null,
    studyId: null,
    ...fields,
    outcome,
  });

/**
 * Runs one study: claims it, checks the brief again and chooses the companies, begins (which paces, applies
 * the daily share and the cap, and fences the one paid call in the database), makes the call, counts the
 * answer and settles it. The sampled profiles live only in this function.
 *
 * A study the brief no longer supports ends with a code and no spend. A study the pacing holds comes back as
 * `sleep` with the time, and the step is run again for it; the cap or the daily share ends the run and the
 * study waits for the next UTC day. A door that answers what it should never answer, or a database failure,
 * throws; a retry then finds the study sampling and does not send it again.
 */
export async function runRoleTalentStudyStep(
  dependencies: RoleTalentStudyStepDependencies,
  command: Readonly<{
    studyId: string | null;
    excludedStudyIds: readonly string[];
    correlationId: string;
  }>,
): Promise<RoleTalentStudyStepResult> {
  const { doors, provider } = dependencies;
  const now = dependencies.now ?? (() => new Date());

  const claim = await doors.claimRoleTalentStudy({
    excludedStudyIds: command.excludedStudyIds,
    studyId: command.studyId,
  });
  if (claim.outcome === "invalid_request") {
    throw new Error("role_talent_study_claim_refused");
  }
  if (claim.outcome !== "claimed") {
    return emptyResult(claim.outcome, { interrupted: claim.interruptedCount });
  }
  const studyId = claim.studyId;
  const base = {
    interrupted: claim.interruptedCount,
    peerTrackingCount: claim.settings.peerTrackingCount,
    roleId: claim.roleId,
    studyId,
  };

  const end = async (
    resultCode: RoleTalentStudyEndCode,
  ): Promise<RoleTalentStudyStepResult> => {
    const ended = await doors.endRoleTalentStudy({ resultCode, studyId });
    if (ended.outcome === "invalid_request") {
      throw new Error("role_talent_study_end_refused");
    }
    if (ended.outcome !== "ended") {
      return emptyResult("skipped", base);
    }
    return emptyResult("ended", { ...base, resultCode, status: "failed" });
  };

  const brief = await loadTalentRoleBrief(
    dependencies.briefSource,
    claim.roleId,
  );
  if (brief.outcome === "role_not_found") return end("role_unavailable");
  if (brief.outcome === "not_ready") return end("brief_not_ready");
  if (brief.brief.fingerprint !== claim.briefFingerprint) {
    return end("brief_changed");
  }
  const functionKey = brief.brief.function.key;
  const functionLabel =
    functionKey === "other" ? null : talentFunctionCrustdataLabels[functionKey];
  if (functionKey === "other" || functionLabel === null) {
    return end("function_not_sampleable");
  }

  const read = await doors.readRoleTalentStudyCompanies({
    clientDomain: brief.brief.companyDomain,
    namedTexts: namedTextsOf(brief.brief.targetCompanies),
    studyId,
  });
  if (read.outcome === "not_found") return emptyResult("skipped", base);
  // An answer that cannot be used is the same on every try, so it ends this study with no spend. Raising
  // would make the claim name the same study first on each retry and every hourly run, and no study behind
  // it would ever run.
  if (read.outcome === "invalid_request" || read.outcome === "unreadable") {
    return end("companies_unreadable");
  }
  const set = decideRoleTalentComparisonSet(
    { clientHeadcount: brief.brief.clientStage?.headcount ?? null },
    read.companies,
    claim.settings,
  );
  if (set.companies.length === 0) return end("no_comparison_companies");

  const admission = await doors.beginRoleTalentStudy({
    briefFingerprint: claim.briefFingerprint,
    comparison: {
      clientHeadcount: set.clientHeadcount,
      industrySource: set.industrySource,
      marketCompanyIds: set.companies.map((company) => company.marketCompanyId),
      sizeBasis: set.sizeBasis,
      widened: set.widened,
      candidatesTruncated: set.candidatesTruncated,
    },
    functionKey,
    seniorityMax: brief.brief.seniority.max,
    seniorityMin: brief.brief.seniority.min,
    studyId,
  });
  switch (admission.outcome) {
    case "waiting":
      return emptyResult("sleep", {
        ...base,
        sleepUntil: admission.nextEligibleAt.toISOString(),
      });
    case "cap_reached":
    case "daily_limit_reached":
      return emptyResult("stopped", {
        ...base,
        stopReason: admission.outcome,
      });
    case "brief_changed":
      return end("brief_changed");
    case "not_eligible":
    case "not_found":
      return emptyResult("skipped", base);
    case "invalid_request":
      throw new Error("role_talent_study_admission_invalid");
    case "admitted":
      break;
  }

  const settings = admission.settings;
  const seniorityLabels = roleTalentStudySeniorityLabels(
    brief.brief.seniority.min,
    brief.brief.seniority.max,
  );
  let sampled: RoleTalentSampleOutcome;
  try {
    sampled = await provider.sample(
      {
        crustCompanyIds: admission.crustCompanyIds,
        functionLabel,
        limit: admission.sampleLimit,
        seniorityLabels,
      },
      Object.freeze({
        correlationId: command.correlationId,
        deadline: new Date(now().getTime() + callDeadlineMilliseconds),
      }),
    );
  } catch {
    // The call may have left the process, so it is settled as unreadable.
    sampled = {
      creditsUsedMilli: null,
      errorCode: "provider_unavailable",
      outcome: "ambiguous",
    };
  }

  const settle = async (
    settlement: CompleteRoleTalentStudyCommand,
  ): Promise<CompleteRoleTalentStudyPortResult> => {
    const recorded = await doors.completeRoleTalentStudy(settlement);
    if (recorded.outcome === "not_found") {
      throw new Error("role_talent_study_missing");
    }
    return recorded;
  };
  const finish = (
    recorded: CompleteRoleTalentStudyPortResult,
    counts: RoleTalentStudyStepCounts | null,
    stopReason: RoleTalentStudyStopReason | null,
  ): RoleTalentStudyStepResult => {
    if (recorded.outcome === "invalid_request") {
      throw new Error("role_talent_study_settlement_refused");
    }
    const status =
      recorded.outcome === "released"
        ? "queued"
        : recorded.status === "completed" ||
            recorded.status === "thin" ||
            recorded.status === "failed"
          ? recorded.status
          : null;
    return emptyResult(stopReason === null ? "ran" : "stopped", {
      ...base,
      counts,
      resultCode: recorded.resultCode,
      status,
      stopReason,
    });
  };

  switch (sampled.outcome) {
    case "accepted": {
      const selected = selectRoleTalentEligiblePeople(
        sampled.profiles,
        set,
        functionLabel,
        seniorityLabels,
      );
      const questions = roleTalentEarlyJoinerQuestions(
        selected.eligible,
        new Map(
          set.companies.map((company) => [
            company.crustCompanyId,
            company.marketCompanyId,
          ]),
        ),
        now().toISOString().slice(0, 10),
      );
      const verdicts = new Map<number, RoleTalentEarlyJoinerVerdict>();
      if (questions.length > 0) {
        try {
          const answered = await answerMarketCompanyAsOfQuestions(
            { now, port: dependencies.asOf },
            questions.map((question) => ({
              kind: "early_joiner" as const,
              marketCompanyId: question.marketCompanyId,
              start: question.start,
            })),
          );
          if (answered.outcome === "answered") {
            for (const [index, question] of questions.entries()) {
              const answer = answered.answers[index];
              if (answer?.kind === "early_joiner") {
                verdicts.set(
                  question.personIndex,
                  roleTalentEarlyJoinerVerdict(answer.answer),
                );
              }
            }
          }
        } catch {
          // The sample is paid for and the early joiner answers are only an addition to it: an as of
          // lookup that fails leaves them unknown and does not lose the counts.
        }
      }
      const droppedRows = sampled.droppedRows;
      const built = buildRoleTalentStudyResult(
        selected.eligible,
        verdicts,
        figuresAsOf(now()),
        settings,
        {
          droppedCount: droppedRows + selected.droppedCount,
          poolEstimate: sampled.poolEstimate,
          providerRowCount: sampled.profiles.length + droppedRows,
        },
      );
      const counts: RoleTalentStudyStepCounts = Object.freeze({
        comparisonCompanies: set.companies.length,
        droppedCount: built.droppedCount,
        earlyJoinerAsked: questions.length,
        earlyJoinerKnown: [...verdicts.values()].filter(
          (verdict) => verdict !== "unknown",
        ).length,
        feeders: built.feeders.length,
        sampleSize: built.sampleSize,
        titles: built.titles.length,
        widened: set.widened,
      });
      const payload: RoleTalentStudyResultPayload = Object.freeze({
        droppedCount: built.droppedCount,
        feeders: built.feeders,
        feedersOmitted: built.feedersOmitted,
        medianRoleTenureMonths: built.medianRoleTenureMonths,
        poolEstimate: built.poolEstimate,
        providerRowCount: built.providerRowCount,
        roleTenureSampleSize: built.roleTenureSampleSize,
        sampleSize: built.sampleSize,
        titles: built.titles,
        titlesOmitted: built.titlesOmitted,
      });
      let recorded = await doors.completeRoleTalentStudy({
        answer: "sampled",
        creditsUsedMilli: sampled.creditsUsedMilli,
        result: payload,
        studyId,
      });
      if (recorded.outcome === "invalid_request") {
        // The answer was paid for but cannot be stored as it is: the study ends failed at what Crustdata
        // reported, instead of staying sampling.
        recorded = await settle({
          answer: "failed",
          creditsUsedMilli: sampled.creditsUsedMilli,
          errorCode: "provider_response_malformed",
          studyId,
        });
      } else if (recorded.outcome === "not_found") {
        throw new Error("role_talent_study_missing");
      }
      return finish(recorded, counts, null);
    }
    case "not_sent":
      return finish(
        await settle({
          answer: "not_sent",
          errorCode: sampled.errorCode,
          studyId,
        }),
        null,
        accountStopReason(sampled.errorCode),
      );
    case "refused": {
      const retryAfterMs =
        sampled.retryAfterMs === null
          ? null
          : Math.min(
              Math.max(Math.trunc(sampled.retryAfterMs), 0),
              retryAfterMaximumMilliseconds,
            );
      return finish(
        await settle({
          answer: "refused",
          errorCode: sampled.errorCode,
          retryAfterMs,
          studyId,
        }),
        null,
        accountStopReason(sampled.errorCode),
      );
    }
    case "failed":
      return finish(
        await settle({
          answer: "failed",
          creditsUsedMilli: sampled.creditsUsedMilli,
          errorCode: sampled.errorCode,
          studyId,
        }),
        null,
        accountStopReason(sampled.errorCode),
      );
    case "ambiguous":
      return finish(
        await settle({
          answer: "ambiguous",
          creditsUsedMilli: sampled.creditsUsedMilli,
          errorCode: sampled.errorCode,
          studyId,
        }),
        null,
        null,
      );
  }
}

// ---------------------------------------------------------------------------
// Feeders as peers
// ---------------------------------------------------------------------------

export type RoleTalentStudyPeerCounts = Readonly<{
  read: number;
  queued: number;
  tracked: number;
  conflict: number;
  limitReached: number;
  idempotencyConflict: number;
  invalid: number;
}>;

const emptyPeerCounts: RoleTalentStudyPeerCounts = Object.freeze({
  conflict: 0,
  idempotencyConflict: 0,
  invalid: 0,
  limitReached: 0,
  queued: 0,
  read: 0,
  tracked: 0,
});

/**
 * Asks for the visible feeders of a settled study that nobody tracks to be tracked as peers, at most `limit`
 * of them, in the order of their rank, each under the key `role-study:<study id>:<Crustdata id>`. The
 * tracking door's own daily limit is the limit that counts: the first answer of `limit_reached` stops the
 * asking, and nothing is retried for this study.
 */
export async function trackRoleTalentStudyFeeders(
  dependencies: Readonly<{
    doors: Pick<RoleTalentStudyWorkerPort, "readRoleTalentStudyFeederPeers">;
    tracking: Pick<
      MarketCompanyTrackingWorkerPort,
      "requestMarketCompanyPeerTracking"
    >;
  }>,
  command: Readonly<{
    studyId: string;
    limit: number;
    correlationId: string;
  }>,
): Promise<RoleTalentStudyPeerCounts> {
  if (command.limit <= 0) return emptyPeerCounts;
  const read = await dependencies.doors.readRoleTalentStudyFeederPeers({
    limit: command.limit,
    studyId: command.studyId,
  });
  if (read.outcome === "invalid_request") {
    throw new Error("role_talent_study_peers_refused");
  }
  if (read.outcome !== "read") return emptyPeerCounts;
  const counts = { ...emptyPeerCounts };
  counts.read = read.peers.length;
  for (const peer of read.peers) {
    const requested = await requestMarketCompanyPeerTracking(
      dependencies.tracking,
      {
        correlationId: command.correlationId,
        crustCompanyId: peer.providerCompanyId,
        domain: null,
        idempotencyKey: `${roleTalentStudyPeerKeyPrefix}${command.studyId}:${peer.providerCompanyId}`,
        name: peer.companyName,
      },
    );
    switch (requested.outcome) {
      case "queued":
        counts.queued += 1;
        break;
      case "tracked":
        counts.tracked += 1;
        break;
      case "conflict":
        counts.conflict += 1;
        break;
      case "idempotency_conflict":
        counts.idempotencyConflict += 1;
        break;
      case "invalid_request":
        counts.invalid += 1;
        break;
      case "limit_reached":
        counts.limitReached += 1;
        return Object.freeze(counts);
    }
  }
  return Object.freeze(counts);
}
