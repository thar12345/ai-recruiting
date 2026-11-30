/**
 * The talent pool as the application sees it: people Provena sourced who were good enough for one Role and
 * did not get the job, and people who said "not now", offered for a later Role.
 *
 * The database decides who is in the pool and who is a candidate for a Role: every rule that reads the outcome
 * record runs there, so no event row crosses this boundary. What the database cannot decide is the location
 * rule, because a brief's rules and a person's location are both free text. This module applies it to what
 * the database answered, and then removes the location text, so no caller sees where a person is. It also
 * compares the live brief with the Role's recorded kind (the record trails the brief by up to an hour) and
 * names the reason of each match as a template key, never a sentence. Nothing here creates a candidacy or
 * contacts anyone.
 */

import {
  talentPoolLocationVerdict,
  talentPoolMatchDoorLimit,
  talentPoolMatchMaximum,
  talentPoolMatchReasonKey,
  talentPoolRefreshPageSize,
  talentPoolRefreshRequestsPerPrepare,
  talentRoleLocationCountries,
  type CareerSeniority,
  type PersonProfileRefreshRequestOutcome,
  type RoleBrainSeniorityLevel,
  type TalentFunctionKey,
  type TalentPoolClosedReason,
  type TalentPoolEndedBy,
  type TalentPoolEndedReasonList,
  type TalentPoolEntryKind,
  type TalentPoolEntryStatus,
  type TalentPoolFurthestStage,
  type TalentPoolListStatusFilter,
  type TalentPoolMatchExclusion,
  type TalentPoolMatchFreshness,
  type TalentRoleBriefMissingPart,
} from "@provena/domain";

import {
  requestPersonProfileRefreshForPoolMatch,
  type PersonProfileRefreshWorkerPort,
} from "./profile-refresh.ts";
import {
  loadTalentRoleBrief,
  loadTalentRoleBriefForMember,
  type TalentRoleBriefMemberPort,
  type TalentRoleBriefSource,
} from "./role-brief.ts";
import type { TalentIntelligenceActor } from "./spend.ts";

/** One page of the pass that keeps the entries current: counts only, never a person. */
export type TalentPoolRefreshPage = Readonly<{
  readCount: number;
  openedCount: number;
  updatedCount: number;
  closedCount: number;
  unchangedCount: number;
  /** Units the outcome record has not projected the ending of yet; their entries were left as they are. */
  awaitingRecordCount: number;
  /** The page stopped at its size, so more people may follow. */
  pageFull: boolean;
  /** The page reached the last person, so the pass is complete and the next one starts again. */
  passComplete: boolean;
}>;

export type RefreshTalentPoolPortResult =
  | (Readonly<{ outcome: "refreshed" }> & TalentPoolRefreshPage)
  | Readonly<{ outcome: "busy" | "invalid_request" }>;

export type TalentPoolRoleKind = Readonly<{
  functionKey: TalentFunctionKey;
  seniorityMin: RoleBrainSeniorityLevel;
  seniorityMax: RoleBrainSeniorityLevel;
}>;

/** The job a person last held, from their career facts. A level can be unknown. */
export type TalentPoolLastJob = Readonly<{
  functionKey: TalentFunctionKey;
  seniorityMin: CareerSeniority;
  seniorityMax: CareerSeniority;
}>;

/**
 * One person the pool offers for a Role, as the database answers. The origin Role is named only when it is
 * the asked Role's own client's. `locationText` is for the location rule and goes no further.
 */
export type TalentPoolMatch = Readonly<{
  personId: string;
  entryId: string;
  kind: TalentPoolEntryKind;
  furthestStage: TalentPoolFurthestStage;
  endedBy: TalentPoolEndedBy;
  /** The month the candidacy ended, `YYYY-MM`. */
  endedOn: string;
  endedReasonList: TalentPoolEndedReasonList | null;
  /** The coded reasons, a Role Brain item code grouped as `role_brain_item`. */
  endedReasonCodes: readonly string[];
  originRoleFilled: boolean;
  ownClient: boolean;
  originRoleId: string | null;
  originKind: TalentPoolRoleKind | null;
  lastJob: TalentPoolLastJob;
  freshness: TalentPoolMatchFreshness;
  profileFreshAt: Date | null;
  locationText: string | null;
}>;

export type TalentPoolMatchCounts = Readonly<
  Record<TalentPoolMatchExclusion, number>
>;

export type TalentPoolMatchesAnswer = Readonly<{
  roleId: string;
  roleKind: TalentPoolRoleKind;
  policyVersion: number;
  recentContactDays: number;
  staleAfterDays: number;
  /** How many people were candidates before any exclusion. */
  candidateCount: number;
  /** People of the Role's function and band beyond the scan ceiling, never scanned and not in any count. */
  truncatedCount: number;
  excluded: TalentPoolMatchCounts;
  matches: readonly TalentPoolMatch[];
}>;

export type LoadRolePoolMatchesPortResult =
  | Readonly<{ outcome: "loaded"; answer: TalentPoolMatchesAnswer }>
  | Readonly<{
      outcome: "role_not_found" | "role_not_ready" | "invalid_request";
    }>;

export type LoadRolePoolMatchesMemberPortResult =
  LoadRolePoolMatchesPortResult | Readonly<{ outcome: "actor_forbidden" }>;

export type TalentPoolEntryView = Readonly<{
  entryId: string;
  personId: string;
  kind: TalentPoolEntryKind;
  status: TalentPoolEntryStatus;
  closedReason: TalentPoolClosedReason | null;
  furthestStage: TalentPoolFurthestStage;
  endedBy: TalentPoolEndedBy;
  /** The day the candidacy ended, `YYYY-MM-DD`, UTC. */
  endedOn: string;
  endedReasonList: TalentPoolEndedReasonList | null;
  endedReasonCodes: readonly string[];
  originRoleId: string;
  originCompanyId: string;
  originRoleFilled: boolean;
  originTrainingUse: "allowed" | "denied" | "unknown";
  originKind: TalentPoolRoleKind | null;
  lastJob: TalentPoolLastJob | null;
  /** For a not-now entry, the first day it may be offered again, `YYYY-MM-DD`. */
  revisitAfter: string | null;
  enteredAt: Date;
  closedAt: Date | null;
  updatedAt: Date;
}>;

export type TalentPoolPageQuery = Readonly<{
  status: TalentPoolListStatusFilter;
  kind: TalentPoolEntryKind | null;
  personId: string | null;
  afterEntryId: string | null;
  limit: number;
}>;

export type TalentPoolPage = Readonly<{
  entries: readonly TalentPoolEntryView[];
  /** The cursor of the next page, null on the last. */
  nextAfterEntryId: string | null;
}>;

export type LoadTalentPoolPortResult =
  | Readonly<{ outcome: "loaded"; page: TalentPoolPage }>
  | Readonly<{ outcome: "invalid_request" }>;

export type LoadTalentPoolMemberPortResult =
  LoadTalentPoolPortResult | Readonly<{ outcome: "actor_forbidden" }>;

/** What the worker runtime calls. */
export interface TalentPoolWorkerPort {
  refreshTalentPoolEntries: (
    command: Readonly<{ limit: number }>,
  ) => Promise<RefreshTalentPoolPortResult>;
  loadRolePoolMatches: (
    query: Readonly<{ roleId: string; limit: number }>,
  ) => Promise<LoadRolePoolMatchesPortResult>;
  loadTalentPool: (
    query: TalentPoolPageQuery,
  ) => Promise<LoadTalentPoolPortResult>;
}

/** What an active Member's screens call. */
export interface TalentPoolMemberPort {
  loadRolePoolMatchesForMember: (
    actor: TalentIntelligenceActor,
    query: Readonly<{ roleId: string; limit: number }>,
  ) => Promise<LoadRolePoolMatchesMemberPortResult>;
  loadTalentPoolForMember: (
    actor: TalentIntelligenceActor,
    query: TalentPoolPageQuery,
  ) => Promise<LoadTalentPoolMemberPortResult>;
}

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

function isUuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}

/** One door call for one page of the pass. The page size is the domain's; no caller chooses it. */
export async function refreshTalentPoolPage(
  dependencies: Readonly<{
    doors: Pick<TalentPoolWorkerPort, "refreshTalentPoolEntries">;
  }>,
): Promise<RefreshTalentPoolPortResult> {
  return dependencies.doors.refreshTalentPoolEntries({
    limit: talentPoolRefreshPageSize,
  });
}

/** What the location rule left out, beside what the database counted. */
export type TalentPoolServedExclusions = TalentPoolMatchCounts &
  Readonly<{ locationIncompatible: number }>;

/** A match as a caller sees it: no location text, whether the location could be checked, a reason key. */
export type TalentPoolServedMatch = Readonly<
  Omit<TalentPoolMatch, "locationText"> & {
    /** compatible when the brief's location rule names the person's country or allows anywhere; else unchecked. */
    location: "compatible" | "unchecked";
    /** The template key of the reason, `not_now` or `second_in_line.<stage>.<ending>`. */
    reasonKey: string;
  }
>;

export type TalentPoolServedMatches = Readonly<{
  roleId: string;
  policyVersion: number;
  recentContactDays: number;
  staleAfterDays: number;
  candidateCount: number;
  truncatedCount: number;
  excluded: TalentPoolServedExclusions;
  matches: readonly TalentPoolServedMatch[];
}>;

export type LoadRolePoolMatchesResult =
  | Readonly<{ outcome: "loaded"; served: TalentPoolServedMatches }>
  | Readonly<{
      outcome: "role_not_ready";
      /** What the brief lacks. Empty when the brief is ready and the Role itself is not: archived, its client not active, or no recorded kind yet. */
      missing: readonly TalentRoleBriefMissingPart[];
    }>
  | Readonly<{
      /** The brief's function or seniority band is not yet the Role's recorded kind: the hourly record has not caught up. */
      outcome: "role_kind_pending";
    }>
  | Readonly<{ outcome: "role_not_found" | "invalid_request" }>;

export type LoadRolePoolMatchesMemberResult =
  LoadRolePoolMatchesResult | Readonly<{ outcome: "actor_forbidden" }>;

function sameKind(
  recorded: TalentPoolRoleKind,
  brief: Readonly<{
    function: Readonly<{ key: TalentFunctionKey }>;
    seniority: Readonly<{
      min: RoleBrainSeniorityLevel;
      max: RoleBrainSeniorityLevel;
    }>;
  }>,
): boolean {
  return (
    recorded.functionKey === brief.function.key &&
    recorded.seniorityMin === brief.seniority.min &&
    recorded.seniorityMax === brief.seniority.max
  );
}

/**
 * Applies the location rule to the database's matches and removes the location text. Only a known mismatch
 * drops a match; at most `talentPoolMatchMaximum` remain, in the database's order. Each served field is
 * named, so a field the database adds later is not passed on until someone decides it may be.
 */
function serve(
  answer: TalentPoolMatchesAnswer,
  locationRules: readonly string[],
): TalentPoolServedMatches {
  const countries = talentRoleLocationCountries(locationRules);
  let locationIncompatible = 0;
  const matches: TalentPoolServedMatch[] = [];
  for (const match of answer.matches) {
    const verdict = talentPoolLocationVerdict(countries, match.locationText);
    if (verdict === "incompatible") {
      locationIncompatible += 1;
      continue;
    }
    if (matches.length >= talentPoolMatchMaximum) continue;
    matches.push(
      Object.freeze({
        endedBy: match.endedBy,
        endedOn: match.endedOn,
        endedReasonCodes: match.endedReasonCodes,
        endedReasonList: match.endedReasonList,
        entryId: match.entryId,
        freshness: match.freshness,
        furthestStage: match.furthestStage,
        kind: match.kind,
        lastJob: match.lastJob,
        location: verdict,
        originKind: match.originKind,
        originRoleFilled: match.originRoleFilled,
        originRoleId: match.originRoleId,
        ownClient: match.ownClient,
        personId: match.personId,
        profileFreshAt: match.profileFreshAt,
        reasonKey: talentPoolMatchReasonKey(match),
      }),
    );
  }
  return Object.freeze({
    candidateCount: answer.candidateCount,
    excluded: Object.freeze({ ...answer.excluded, locationIncompatible }),
    matches: Object.freeze(matches),
    policyVersion: answer.policyVersion,
    recentContactDays: answer.recentContactDays,
    roleId: answer.roleId,
    staleAfterDays: answer.staleAfterDays,
    truncatedCount: answer.truncatedCount,
  });
}

const refusedRequest = Object.freeze({ outcome: "invalid_request" as const });

/**
 * The people the pool offers for a Role the worker names. The brief decides readiness first, without a door
 * call; the database's recorded kind must be the brief's, or the answer is `role_kind_pending`; then the
 * location rule is applied and the location text removed.
 */
export async function loadRolePoolMatches(
  dependencies: Readonly<{
    doors: Pick<TalentPoolWorkerPort, "loadRolePoolMatches">;
    briefs: TalentRoleBriefSource;
  }>,
  query: Readonly<{ roleId: string }>,
): Promise<LoadRolePoolMatchesResult> {
  if (!isUuid(query.roleId)) return refusedRequest;
  const brief = await loadTalentRoleBrief(dependencies.briefs, query.roleId);
  if (brief.outcome === "role_not_found") {
    return Object.freeze({ outcome: "role_not_found" as const });
  }
  if (brief.outcome === "not_ready") {
    return Object.freeze({
      missing: brief.missing,
      outcome: "role_not_ready" as const,
    });
  }
  const loaded = await dependencies.doors.loadRolePoolMatches({
    limit: talentPoolMatchDoorLimit,
    roleId: query.roleId,
  });
  if (loaded.outcome === "role_not_ready") {
    return Object.freeze({
      missing: Object.freeze([]),
      outcome: "role_not_ready" as const,
    });
  }
  if (loaded.outcome !== "loaded") {
    return Object.freeze({ outcome: loaded.outcome });
  }
  if (!sameKind(loaded.answer.roleKind, brief.brief)) {
    return Object.freeze({ outcome: "role_kind_pending" as const });
  }
  return Object.freeze({
    outcome: "loaded" as const,
    served: serve(loaded.answer, brief.brief.locationRules),
  });
}

/** The same for an active Member's screen. */
export async function loadRolePoolMatchesForMember(
  dependencies: Readonly<{
    doors: Pick<TalentPoolMemberPort, "loadRolePoolMatchesForMember">;
    briefs: Pick<
      TalentRoleBriefMemberPort,
      "readTalentRoleBriefInputsForMember"
    >;
  }>,
  actor: TalentIntelligenceActor,
  query: Readonly<{ roleId: string }>,
): Promise<LoadRolePoolMatchesMemberResult> {
  if (
    !isUuid(query.roleId) ||
    !isUuid(actor.actorMemberId) ||
    !isUuid(actor.actorAuthUserId)
  ) {
    return refusedRequest;
  }
  const brief = await loadTalentRoleBriefForMember(
    dependencies.briefs,
    actor,
    query.roleId,
  );
  if (brief.outcome === "not_ready") {
    return Object.freeze({
      missing: brief.missing,
      outcome: "role_not_ready" as const,
    });
  }
  if (!("brief" in brief)) {
    return Object.freeze({ outcome: brief.outcome });
  }
  const loaded = await dependencies.doors.loadRolePoolMatchesForMember(actor, {
    limit: talentPoolMatchDoorLimit,
    roleId: query.roleId,
  });
  if (loaded.outcome === "role_not_ready") {
    return Object.freeze({
      missing: Object.freeze([]),
      outcome: "role_not_ready" as const,
    });
  }
  if (loaded.outcome !== "loaded") {
    return Object.freeze({ outcome: loaded.outcome });
  }
  if (!sameKind(loaded.answer.roleKind, brief.brief)) {
    return Object.freeze({ outcome: "role_kind_pending" as const });
  }
  return Object.freeze({
    outcome: "loaded" as const,
    served: serve(loaded.answer, brief.brief.locationRules),
  });
}

export type PrepareRolePoolMatchesResult =
  | Readonly<{
      outcome: "prepared";
      /** The matches whose profile is fresh: the only ones that may be offered now. */
      ready: readonly TalentPoolServedMatch[];
      /** Matches that are stale or already waiting for a refresh, not offered yet. */
      awaitingRefreshCount: number;
      /** Refresh requests that were queued or were already queued by an earlier call. */
      refreshRequestedCount: number;
      /** Requests the profile refresh declined, by its outcome (suppressed, recently_checked, ...). */
      refreshRefusedCounts: Readonly<
        Partial<Record<PersonProfileRefreshRequestOutcome, number>>
      >;
      excluded: TalentPoolServedExclusions;
      candidateCount: number;
      truncatedCount: number;
    }>
  | Exclude<LoadRolePoolMatchesResult, Readonly<{ outcome: "loaded" }>>;

function utcDay(moment: Date): string {
  return moment.toISOString().slice(0, 10);
}

/**
 * Reads a Role's matches and asks the profile refresh to check the stale ones before anyone offers them:
 * at most `talentPoolRefreshRequestsPerPrepare` requests a call, each keyed by Role, person and UTC day so
 * a repeat the same day is the same request. Only fresh matches are returned as ready. A person who has
 * moved to an unsuitable job drops out when their career facts are rebuilt from the refreshed profile, and
 * one who is not found is left out by the next read. The requests spend nothing until the profile refresh
 * runs with the talent intelligence gate on.
 */
export async function prepareRolePoolMatches(
  dependencies: Readonly<{
    doors: Pick<TalentPoolWorkerPort, "loadRolePoolMatches">;
    briefs: TalentRoleBriefSource;
    refreshes: Pick<
      PersonProfileRefreshWorkerPort,
      "requestPersonProfileRefreshForPoolMatch"
    >;
    now?: () => Date;
  }>,
  command: Readonly<{ roleId: string; correlationId: string }>,
): Promise<PrepareRolePoolMatchesResult> {
  if (!isUuid(command.correlationId)) return refusedRequest;
  const loaded = await loadRolePoolMatches(dependencies, {
    roleId: command.roleId,
  });
  if (loaded.outcome !== "loaded") return loaded;
  const day = utcDay((dependencies.now ?? (() => new Date()))());
  const ready = loaded.served.matches.filter(
    (match) => match.freshness === "fresh",
  );
  const stale = loaded.served.matches.filter(
    (match) => match.freshness === "stale",
  );
  let requested = 0;
  const refused: Partial<Record<PersonProfileRefreshRequestOutcome, number>> =
    {};
  for (const match of stale.slice(0, talentPoolRefreshRequestsPerPrepare)) {
    const result = await requestPersonProfileRefreshForPoolMatch(
      { port: dependencies.refreshes },
      {
        correlationId: command.correlationId,
        idempotencyKey: `talent-pool:${command.roleId}:${match.personId}:${day}`,
        personId: match.personId,
        roleId: command.roleId,
      },
    );
    if (
      result.outcome === "requested" ||
      result.outcome === "already_requested"
    ) {
      requested += 1;
    } else {
      refused[result.outcome] = (refused[result.outcome] ?? 0) + 1;
    }
  }
  return Object.freeze({
    awaitingRefreshCount: loaded.served.matches.length - ready.length,
    candidateCount: loaded.served.candidateCount,
    excluded: loaded.served.excluded,
    outcome: "prepared" as const,
    ready: Object.freeze(ready),
    refreshRefusedCounts: Object.freeze(refused),
    refreshRequestedCount: requested,
    truncatedCount: loaded.served.truncatedCount,
  });
}

function pageQueryIsValid(query: TalentPoolPageQuery): boolean {
  return (
    ["open", "closed", "all"].includes(query.status) &&
    (query.kind === null ||
      query.kind === "second_in_line" ||
      query.kind === "not_now") &&
    (query.personId === null || isUuid(query.personId)) &&
    (query.afterEntryId === null || isUuid(query.afterEntryId)) &&
    Number.isInteger(query.limit) &&
    query.limit >= 1 &&
    query.limit <= 200
  );
}

/** A page of entries for the worker. An invalid request makes no door call. */
export async function loadTalentPool(
  dependencies: Readonly<{
    doors: Pick<TalentPoolWorkerPort, "loadTalentPool">;
  }>,
  query: TalentPoolPageQuery,
): Promise<LoadTalentPoolPortResult> {
  if (!pageQueryIsValid(query)) return refusedRequest;
  return dependencies.doors.loadTalentPool(query);
}

/** A page of entries for an active Member. An invalid request makes no door call. */
export async function loadTalentPoolForMember(
  dependencies: Readonly<{
    doors: Pick<TalentPoolMemberPort, "loadTalentPoolForMember">;
  }>,
  actor: TalentIntelligenceActor,
  query: TalentPoolPageQuery,
): Promise<LoadTalentPoolMemberPortResult> {
  if (
    !pageQueryIsValid(query) ||
    !isUuid(actor.actorMemberId) ||
    !isUuid(actor.actorAuthUserId)
  ) {
    return refusedRequest;
  }
  return dependencies.doors.loadTalentPoolForMember(actor, query);
}
