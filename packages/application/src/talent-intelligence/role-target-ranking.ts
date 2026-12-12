/**
 * The ranked list of target companies for a Role. This is the only writer of a Role's sets: it reads what is
 * stored (the brief, the role study, openness for the team, the outcome record, each company's history)
 * through ports, hands it to the domain's rules, and publishes the answer, which the database refuses unless
 * it is exactly what the rules produce. A ranking is asked for by a job or a Member as a request row, several
 * requests for one Role cost one rebuild, and a run settles every request it read so a lost or merged event
 * is never a lost request. Nothing here calls a provider or names a person: every figure is a company's and
 * every id a company's or a Role's.
 */

import { roleTargetSearchHintsSchema } from "@provena/contracts";
import {
  companyAsOfSettingsFromPolicy,
  rankRoleTargets,
  roleTargetAutoRequestReasons,
  roleTargetInputsFingerprint,
  roleTargetNamedMaximum,
  roleTargetSettingsFromPolicy,
  roleTargetSources,
  roleTargetStageDays,
  roleTargetWatchPageSize,
  type MarketCompanyAsOfHistory,
  type MarketOpennessForFunction,
  type MarketOpennessState,
  type OutcomeStatsKindBasis,
  type OutcomeStatsScope,
  type RoleTargetAutoRequestReason,
  type RoleTargetCandidate,
  type RoleTargetExclusionCountKey,
  type RoleTargetExclusionReason,
  type RoleTargetFeederUnresolvedKind,
  type RoleTargetIndustrySource,
  type RoleTargetMemberRequestOutcome,
  type RoleTargetNamedResolution,
  type RoleTargetPart,
  type RoleTargetPartEntry,
  type RoleTargetPublishKind,
  type RoleTargetRanking,
  type RoleTargetReason,
  type RoleTargetRequestReason,
  type RoleTargetRequestOutcome,
  type RoleTargetSearchHints,
  type RoleTargetSource,
  type RoleTargetStageVerdict,
  type RoleTargetStudyInput,
  type RoleTargetThinReason,
  type RoleTargetWalkAdvanceOutcome,
  type TalentFunctionKey,
  type TalentIntelligencePolicyValues,
} from "@provena/domain";

import type { MarketCompanyAsOfWorkerPort } from "./company-as-of.ts";
import type { MarketOpennessWorkerPort } from "./market-openness.ts";
import { loadMarketOpennessForFunction } from "./market-openness.ts";
import type { CompanyOutcomeStats } from "./outcome-stats.ts";
import {
  loadTalentRoleBrief,
  type TalentRoleBriefSource,
} from "./role-brief.ts";
import type { RoleTalentStudyWorkerPort } from "./role-talent-study.ts";
import type { TalentIntelligenceActor } from "./spend.ts";

// ---------------------------------------------------------------------------
// What the doors answer
// ---------------------------------------------------------------------------

export type RequestRoleTargetRankingPortResult =
  | Readonly<{
      outcome: Extract<
        RoleTargetRequestOutcome,
        "requested" | "already_pending"
      >;
      requestId: string;
    }>
  | Readonly<{
      outcome: Exclude<
        RoleTargetRequestOutcome,
        "requested" | "already_pending"
      >;
    }>;

export type RequestRoleTargetRankingForMemberPortResult =
  | RequestRoleTargetRankingPortResult
  | Readonly<{
      outcome: Extract<RoleTargetMemberRequestOutcome, "actor_forbidden">;
    }>;

/** What the sweep needs of one active Role. */
export type RoleTargetWatchRole = Readonly<{
  roleId: string;
  /** A request is pending within sixty minutes. */
  pendingRequest: boolean;
  currentSet: Readonly<{
    setId: string;
    briefFingerprint: string;
    studyId: string | null;
    functionKey: TalentFunctionKey;
    listed: readonly Readonly<{
      marketCompanyId: string;
      opennessState: MarketOpennessState | null;
      opennessScore: number | null;
    }>[];
  }> | null;
  latestStudyId: string | null;
  /** When the last settled request that stored or confirmed a set was made, as an ISO text. */
  lastRankRequestedAt: string | null;
  latestOutcomeProjectedAt: string | null;
  /** A feeder that was untracked when the set was built is tracked now. */
  feedersTracked: boolean;
}>;

export type WalkRoleTargetRankingRolesPortResult =
  | Readonly<{
      outcome: "listed";
      roles: readonly RoleTargetWatchRole[];
      scannedCount: number;
      finished: boolean;
      /** The key the window was read from, null at the start of a lap. The advance must name it. */
      afterRoleId: string | null;
      /** The key to move the cursor to: the last key read, null when the lap ended. */
      nextAfterRoleId: string | null;
    }>
  | Readonly<{ outcome: "busy" }>
  | Readonly<{ outcome: "invalid_request" }>;

export type AdvanceRoleTargetRankingWalkPortResult = Readonly<{
  /** `stale`: the cursor was no longer at the key the window was read from, so it did not move. */
  outcome: RoleTargetWalkAdvanceOutcome;
}>;

export type RoleTargetPolicySettings = Readonly<{
  policyVersionId: string;
  policyVersion: number;
  /** The eleven settings by column name. */
  values: TalentIntelligencePolicyValues;
}>;

export type LoadRoleTargetRankingStatePortResult =
  | Readonly<{
      outcome: "loaded";
      pendingRequestIds: readonly string[];
      /**
       * How many triggers had found those requests pending when the state was read. The run gives it back
       * when it settles them, and a larger count then means a trigger arrived after the read.
       */
      retriggersSeen: number;
      current: Readonly<{
        setId: string;
        setNumber: number;
        inputsFingerprint: string;
      }> | null;
      settings: RoleTargetPolicySettings;
    }>
  | Readonly<{ outcome: "role_not_found" }>;

export type RoleTargetCompanyRead = Readonly<{
  marketCompanyId: string;
  name: string;
  trackingStatus: "tracked" | "dormant";
  exclusion: Exclude<RoleTargetExclusionReason, "above_client"> | null;
}>;

export type RoleTargetCandidatesRead = Readonly<{
  client: Readonly<{ marketCompanyId: string }> | null;
  industrySource: RoleTargetIndustrySource;
  industryKeys: readonly string[];
  industryTruncated: boolean;
  named: readonly Readonly<{
    ordinal: number;
    marketCompanyId: string | null;
    resolution: RoleTargetNamedResolution;
  }>[];
  feeders: readonly Readonly<{
    rank: number;
    marketCompanyId: string | null;
    unresolved: RoleTargetFeederUnresolvedKind | null;
  }>[];
  industry: readonly string[];
  companies: readonly RoleTargetCompanyRead[];
}>;

export type ReadRoleTargetCandidatesPortResult =
  | Readonly<{ outcome: "read"; candidates: RoleTargetCandidatesRead }>
  | Readonly<{ outcome: "role_not_found" | "invalid_request" }>;

/** An entry of a set as the worker publishes it. */
export type RoleTargetPublishedEntry = Readonly<{
  rank: number;
  marketCompanyId: string;
  companyName: string;
  companyNameKey: string;
  score: number;
  sources: readonly RoleTargetSource[];
  /** Each present part: its value, its points and the whole-number figures. */
  parts: Readonly<
    Partial<Record<RoleTargetPart, Readonly<Record<string, number>>>>
  >;
  reasons: readonly RoleTargetReason[];
  unavailableParts: readonly RoleTargetPart[];
  opennessState: MarketOpennessState | null;
  opennessScore: number | null;
  stageVerdict: RoleTargetStageVerdict | null;
}>;

export type RoleTargetPublishedSet = Readonly<{
  inputsFingerprint: string;
  briefFingerprint: string;
  functionKey: TalentFunctionKey;
  studyId: string | null;
  studyUsed: boolean;
  thinInputs: boolean;
  thinReason: RoleTargetThinReason | null;
  outcomeScope: OutcomeStatsScope | null;
  outcomeKindBasis: OutcomeStatsKindBasis | null;
  stageChecked: boolean;
  unavailableParts: readonly RoleTargetPart[];
  exclusions: Readonly<Record<RoleTargetExclusionCountKey, number>>;
  untrackedFeederProviderIds: readonly string[];
  hints: RoleTargetSearchHints;
  entries: readonly RoleTargetPublishedEntry[];
}>;

export type PublishRoleTargetRecommendationsCommand = Readonly<{
  roleId: string;
  requestIds: readonly string[];
  kind: RoleTargetPublishKind;
  /** The policy version the set was ranked under; null unless `kind` is `ranked`. */
  policyVersionId: string | null;
  /** The set; null unless `kind` is `ranked`. */
  set: RoleTargetPublishedSet | null;
  /** The retriggers the state read returned for these requests. */
  retriggersSeen: number;
  correlationId: string;
}>;

export type PublishRoleTargetRecommendationsPortResult =
  | Readonly<{
      outcome: "stored" | "unchanged";
      setId: string;
      setNumber: number;
      settledCount: number;
      /** A trigger found a request pending after the state was read, so the database asked for another ranking. */
      followUpRequested: boolean;
    }>
  | Readonly<{
      outcome: "settled";
      settledCount: number;
      followUpRequested: boolean;
    }>
  | Readonly<{ outcome: "role_not_found" | "invalid_request" }>;

export type RoleTargetEntryView = Readonly<{
  rank: number;
  marketCompanyId: string;
  companyName: string;
  score: number;
  sources: readonly RoleTargetSource[];
  parts: Readonly<
    Partial<Record<RoleTargetPart, Readonly<Record<string, number>>>>
  >;
  reasons: readonly RoleTargetReason[];
  unavailableParts: readonly RoleTargetPart[];
  opennessState: MarketOpennessState | null;
  opennessScore: number | null;
  stageVerdict: RoleTargetStageVerdict | null;
}>;

type RoleTargetSetBase = Readonly<{
  setId: string;
  setNumber: number;
  builtAt: string;
  briefFingerprint: string;
  functionKey: TalentFunctionKey;
  studyId: string | null;
  studyUsed: boolean;
  thinInputs: boolean;
  thinReason: RoleTargetThinReason | null;
  outcomeScope: OutcomeStatsScope | null;
  outcomeKindBasis: OutcomeStatsKindBasis | null;
  stageChecked: boolean;
  unavailableParts: readonly RoleTargetPart[];
  exclusions: Readonly<Record<RoleTargetExclusionCountKey, number>>;
  policyVersion: number;
  entries: readonly RoleTargetEntryView[];
}>;

/** A set as the database returns it: the hints are a checked object the contract has not read yet. */
export type RoleTargetSetFromDoor = RoleTargetSetBase &
  Readonly<{ hints: unknown }>;

/** A set as a reader sees it, with its hints read by the contract. */
export type RoleTargetSetView = RoleTargetSetBase &
  Readonly<{ hints: RoleTargetSearchHints }>;

export type RoleTargetRequestState = Readonly<{
  pending: Readonly<{
    reason: RoleTargetRequestReason;
    requestedAt: string;
  }> | null;
  lastSettled: Readonly<{
    outcome: "stored" | "unchanged" | "brief_not_ready" | "role_unavailable";
    settledAt: string;
  }> | null;
}>;

export type LoadRoleTargetRecommendationsPortResult =
  | Readonly<{
      outcome: "loaded";
      set: RoleTargetSetFromDoor | null;
      state: RoleTargetRequestState;
    }>
  | Readonly<{ outcome: "role_not_found" }>;

export type LoadRoleTargetRecommendationsMemberPortResult =
  | LoadRoleTargetRecommendationsPortResult
  | Readonly<{ outcome: "actor_forbidden" }>;

export type RoleTargetChanges = Readonly<{
  currentSetId: string;
  currentSetNumber: number;
  previousSetId: string | null;
  firstSet: boolean;
  movePlaces: number;
  entered: readonly Readonly<{
    marketCompanyId: string;
    companyName: string;
    rank: number;
  }>[];
  left: readonly Readonly<{
    marketCompanyId: string;
    companyName: string;
    previousRank: number;
  }>[];
  moved: readonly Readonly<{
    marketCompanyId: string;
    companyName: string;
    from: number;
    to: number;
  }>[];
}>;

export type LoadRoleTargetRecommendationChangesPortResult =
  | Readonly<{ outcome: "loaded"; changes: RoleTargetChanges | null }>
  | Readonly<{ outcome: "role_not_found" }>;

export type LoadRoleTargetRecommendationChangesMemberPortResult =
  | LoadRoleTargetRecommendationChangesPortResult
  | Readonly<{ outcome: "actor_forbidden" }>;

/** What the worker runtime calls. */
export interface RoleTargetWorkerPort {
  requestRoleTargetRanking: (
    command: Readonly<{
      roleId: string;
      reason: RoleTargetAutoRequestReason;
      idempotencyKey: string;
      correlationId: string;
    }>,
  ) => Promise<RequestRoleTargetRankingPortResult>;
  walkRoleTargetRankingRoles: (
    command: Readonly<{ limit: number }>,
  ) => Promise<WalkRoleTargetRankingRolesPortResult>;
  advanceRoleTargetRankingWalk: (
    command: Readonly<{
      expectedAfterRoleId: string | null;
      nextAfterRoleId: string | null;
      scannedCount: number;
      finished: boolean;
    }>,
  ) => Promise<AdvanceRoleTargetRankingWalkPortResult>;
  loadRoleTargetRankingState: (
    command: Readonly<{ roleId: string }>,
  ) => Promise<LoadRoleTargetRankingStatePortResult>;
  readRoleTargetCandidates: (
    command: Readonly<{
      roleId: string;
      namedTexts: readonly string[];
      feeders: readonly Readonly<{
        rank: number;
        marketCompanyId: string | null;
        providerCompanyId: string | null;
      }>[];
      functionKey: TalentFunctionKey;
    }>,
  ) => Promise<ReadRoleTargetCandidatesPortResult>;
  publishRoleTargetRecommendations: (
    command: PublishRoleTargetRecommendationsCommand,
  ) => Promise<PublishRoleTargetRecommendationsPortResult>;
  loadRoleTargetRecommendations: (
    command: Readonly<{ roleId: string }>,
  ) => Promise<LoadRoleTargetRecommendationsPortResult>;
  loadRoleTargetRecommendationChanges: (
    command: Readonly<{ roleId: string }>,
  ) => Promise<LoadRoleTargetRecommendationChangesPortResult>;
}

/** What the web runtime calls. */
export interface RoleTargetMemberPort {
  requestRoleTargetRankingForMember: (
    command: TalentIntelligenceActor &
      Readonly<{
        roleId: string;
        idempotencyKey: string;
        correlationId: string;
      }>,
  ) => Promise<RequestRoleTargetRankingForMemberPortResult>;
  loadRoleTargetRecommendationsForMember: (
    command: TalentIntelligenceActor & Readonly<{ roleId: string }>,
  ) => Promise<LoadRoleTargetRecommendationsMemberPortResult>;
  loadRoleTargetRecommendationChangesForMember: (
    command: TalentIntelligenceActor & Readonly<{ roleId: string }>,
  ) => Promise<LoadRoleTargetRecommendationChangesMemberPortResult>;
}

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

function isUuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}

/** The longest key a caller gives, in code points, as the database counts them. */
const idempotencyKeyMaximum = 128;

function isKey(value: unknown): value is string {
  return (
    typeof value === "string" &&
    [...value].length >= 1 &&
    [...value].length <= idempotencyKeyMaximum
  );
}

const refusedBeforeTheDoor = Object.freeze({
  outcome: "invalid_request" as const,
});

/**
 * A job asks for a ranking of a Role. The shape is checked before the door is called, so a malformed call
 * never reaches the database.
 */
export async function requestRoleTargetRanking(
  port: Pick<RoleTargetWorkerPort, "requestRoleTargetRanking">,
  command: Readonly<{
    roleId: string;
    reason: RoleTargetAutoRequestReason;
    idempotencyKey: string;
    correlationId: string;
  }>,
): Promise<RequestRoleTargetRankingPortResult> {
  if (
    !isUuid(command.roleId) ||
    !isUuid(command.correlationId) ||
    !isKey(command.idempotencyKey) ||
    !(roleTargetAutoRequestReasons as readonly string[]).includes(
      command.reason,
    )
  ) {
    return refusedBeforeTheDoor;
  }
  return port.requestRoleTargetRanking(command);
}

/** An active Member asks for a ranking of a Role. */
export async function requestRoleTargetRankingForMember(
  port: Pick<RoleTargetMemberPort, "requestRoleTargetRankingForMember">,
  actor: TalentIntelligenceActor,
  command: Readonly<{
    roleId: string;
    idempotencyKey: string;
    correlationId: string;
  }>,
): Promise<RequestRoleTargetRankingForMemberPortResult> {
  if (
    !isUuid(command.roleId) ||
    !isUuid(command.correlationId) ||
    !isKey(command.idempotencyKey)
  ) {
    return refusedBeforeTheDoor;
  }
  return port.requestRoleTargetRankingForMember({ ...actor, ...command });
}

// ---------------------------------------------------------------------------
// One run
// ---------------------------------------------------------------------------

export type RankRoleTargetCompaniesDependencies = Readonly<{
  doors: Pick<
    RoleTargetWorkerPort,
    | "loadRoleTargetRankingState"
    | "publishRoleTargetRecommendations"
    | "readRoleTargetCandidates"
  > &
    TalentRoleBriefSource &
    Pick<RoleTalentStudyWorkerPort, "loadRoleTalentStudy"> &
    MarketOpennessWorkerPort &
    MarketCompanyAsOfWorkerPort;
  outcomeStats: CompanyOutcomeStats;
  now: () => Date;
}>;

export type RankRoleTargetCompaniesResult = Readonly<{
  outcome:
    | "nothing_pending"
    | "stored"
    | "unchanged"
    | "brief_not_ready"
    | "role_unavailable";
  setId: string | null;
  setNumber: number | null;
  /** How many requests this run settled. */
  settledCount: number;
  /** Whether it left a follow-up request for a trigger that arrived after it read its state. */
  followUpRequested: boolean;
  counts: Readonly<{
    entries: number;
    candidates: number;
    excluded: number;
    unavailableForAll: number;
  }>;
}>;

const emptyRunCounts = Object.freeze({
  candidates: 0,
  entries: 0,
  excluded: 0,
  unavailableForAll: 0,
});

const sourceOrder = (source: RoleTargetSource) =>
  roleTargetSources.indexOf(source);

/**
 * The texts of the brief's target companies the door can take, in the brief's order: at most fifty, each of
 * 1 to 300 characters. A longer list counts what it leaves out, and a text the door could not read counts as
 * one that cannot be identified.
 */
function namedTextsOf(items: readonly Readonly<{ text: string }>[]): Readonly<{
  texts: readonly string[];
  overflow: number;
  unreadable: number;
}> {
  const texts: string[] = [];
  let overflow = 0;
  let unreadable = 0;
  for (const item of items) {
    const text = item.text.trim();
    const length = [...text].length;
    if (length < 1 || length > 300) {
      unreadable += 1;
    } else if (texts.length < roleTargetNamedMaximum) {
      texts.push(text);
    } else {
      overflow += 1;
    }
  }
  return Object.freeze({ overflow, texts: Object.freeze(texts), unreadable });
}

type StudyView = NonNullable<
  Extract<
    Awaited<ReturnType<RoleTalentStudyWorkerPort["loadRoleTalentStudy"]>>,
    { outcome: "loaded" }
  >["study"]
>;

function studyInputOf(
  study: StudyView,
  currentForBrief: boolean,
): RoleTargetStudyInput {
  return Object.freeze({
    currentForBrief,
    maxVisibleShareBp: study.feeders.reduce(
      (top, feeder) => Math.max(top, feeder.shareBp),
      0,
    ),
    medianRoleTenureMonths: study.medianRoleTenureMonths,
    quality: study.quality,
    roleTenureSampleSize: study.roleTenureSampleSize,
    sampleSize: study.sampleSize,
    studyId: study.studyId,
    titles: study.titles.map((title) => ({
      normalizedTitle: title.normalizedTitle,
      peopleCount: title.peopleCount,
      title: title.title,
    })),
  });
}

function publishedSetOf(
  ranking: RoleTargetRanking,
  base: Readonly<{
    inputsFingerprint: string;
    briefFingerprint: string;
    functionKey: TalentFunctionKey;
    studyId: string | null;
    untrackedFeederProviderIds: readonly string[];
  }>,
): RoleTargetPublishedSet {
  return Object.freeze({
    briefFingerprint: base.briefFingerprint,
    entries: ranking.entries.map((entry) => {
      const parts: Partial<Record<RoleTargetPart, Record<string, number>>> = {};
      for (const [part, made] of Object.entries(entry.parts) as [
        RoleTargetPart,
        RoleTargetPartEntry,
      ][]) {
        parts[part] = {
          ...made.figures,
          points: made.points,
          value: made.value,
        };
      }
      return Object.freeze({
        companyName: entry.companyName,
        companyNameKey: entry.companyNameKey,
        marketCompanyId: entry.marketCompanyId,
        opennessScore: entry.opennessScore,
        opennessState: entry.opennessState,
        parts,
        rank: entry.rank,
        reasons: entry.reasons,
        score: entry.score,
        sources: entry.sources,
        stageVerdict: entry.stageVerdict,
        unavailableParts: entry.unavailableParts,
      });
    }),
    exclusions: ranking.exclusions,
    functionKey: base.functionKey,
    hints: roleTargetSearchHintsSchema.parse(ranking.hints),
    inputsFingerprint: base.inputsFingerprint,
    outcomeKindBasis: ranking.outcomeKindBasis,
    outcomeScope: ranking.outcomeScope,
    stageChecked: ranking.stageChecked,
    studyId: base.studyId,
    studyUsed: ranking.studyUsed,
    thinInputs: ranking.thinInputs,
    thinReason: ranking.thinReason,
    unavailableParts: ranking.unavailableParts,
    untrackedFeederProviderIds: base.untrackedFeederProviderIds,
  });
}

/**
 * Rebuilds one Role's list. It reads the Role's pending requests and the current set; with none pending it
 * stops. A Role whose brief is gone or not ready settles its requests and stores no set. Otherwise it reads
 * the latest usable study (used only when usable and made for this brief, else the list says it is thin),
 * the candidates, how open each is for the team, how people from each fared, and each company's history,
 * ranks them by the domain's rules and publishes the answer with every request it read. A set whose inputs
 * equal the current set's is answered `unchanged` by the database and stores nothing. The state it read says
 * how many triggers had found the requests pending; the publish door is given that count back and, when the
 * requests carry more, asks for another ranking in the same transaction, because a trigger that arrived
 * after the state was read is not in what this run ranked. A door that refuses what this function sent is a
 * defect and throws, so the requests stay pending for the next run.
 */
export async function rankRoleTargetCompanies(
  dependencies: RankRoleTargetCompaniesDependencies,
  command: Readonly<{ roleId: string; correlationId: string }>,
): Promise<RankRoleTargetCompaniesResult> {
  const { doors, outcomeStats } = dependencies;
  const state = await doors.loadRoleTargetRankingState({
    roleId: command.roleId,
  });
  if (state.outcome === "role_not_found") {
    return Object.freeze({
      counts: emptyRunCounts,
      followUpRequested: false,
      outcome: "role_unavailable" as const,
      setId: null,
      setNumber: null,
      settledCount: 0,
    });
  }
  if (state.pendingRequestIds.length === 0) {
    return Object.freeze({
      counts: emptyRunCounts,
      followUpRequested: false,
      outcome: "nothing_pending" as const,
      setId: null,
      setNumber: null,
      settledCount: 0,
    });
  }
  const settings = roleTargetSettingsFromPolicy(state.settings.values);
  const asOfSettings = companyAsOfSettingsFromPolicy(state.settings.values);

  const settleWithoutSet = async (
    kind: Extract<
      RoleTargetPublishKind,
      "brief_not_ready" | "role_unavailable"
    >,
  ): Promise<RankRoleTargetCompaniesResult> => {
    const published = await doors.publishRoleTargetRecommendations({
      correlationId: command.correlationId,
      kind,
      policyVersionId: null,
      requestIds: state.pendingRequestIds,
      retriggersSeen: state.retriggersSeen,
      roleId: command.roleId,
      set: null,
    });
    if (published.outcome !== "settled") {
      throw new Error("role_target_settle_refused");
    }
    return Object.freeze({
      counts: emptyRunCounts,
      followUpRequested: published.followUpRequested,
      outcome: kind,
      setId: null,
      setNumber: null,
      settledCount: published.settledCount,
    });
  };

  const brief = await loadTalentRoleBrief(doors, command.roleId);
  if (brief.outcome === "role_not_found") {
    return settleWithoutSet("role_unavailable");
  }
  if (brief.outcome === "not_ready") {
    return settleWithoutSet("brief_not_ready");
  }
  const functionKey = brief.brief.function.key;

  const studyRead = await doors.loadRoleTalentStudy({ roleId: command.roleId });
  if (studyRead.outcome !== "loaded") {
    throw new Error("role_target_study_refused");
  }
  const studyView = studyRead.study;
  const study =
    studyView === null
      ? null
      : studyInputOf(
          studyView,
          studyView.briefFingerprint === brief.brief.fingerprint,
        );
  const feeders =
    studyView !== null && study !== null && study.currentForBrief
      ? studyView.feeders.slice(0, 100)
      : [];

  const named = namedTextsOf(brief.brief.targetCompanies);
  const candidatesRead = await doors.readRoleTargetCandidates({
    feeders: feeders.map((feeder) => ({
      marketCompanyId: feeder.marketCompanyId,
      providerCompanyId: feeder.providerCompanyId,
      rank: feeder.rank,
    })),
    functionKey,
    namedTexts: named.texts,
    roleId: command.roleId,
  });
  if (candidatesRead.outcome !== "read") {
    throw new Error("role_target_candidates_refused");
  }
  const read = candidatesRead.candidates;

  const companies = new Map(
    read.companies.map((company) => [company.marketCompanyId, company]),
  );
  const sources = new Map<string, Set<RoleTargetSource>>();
  const addSource = (id: string, source: RoleTargetSource) => {
    const found = sources.get(id) ?? new Set<RoleTargetSource>();
    found.add(source);
    sources.set(id, found);
  };
  const namedOrdinal = new Map<string, number>();
  let unresolvedNamed = named.unreadable;
  for (const entry of read.named) {
    if (entry.marketCompanyId === null) {
      unresolvedNamed += 1;
      continue;
    }
    addSource(entry.marketCompanyId, "named");
    const earlier = namedOrdinal.get(entry.marketCompanyId);
    if (earlier === undefined || entry.ordinal < earlier) {
      namedOrdinal.set(entry.marketCompanyId, entry.ordinal);
    }
  }
  const feederOf = new Map<
    string,
    NonNullable<RoleTargetCandidate["feeder"]>
  >();
  let untrackedFeeders = 0;
  let nameOnlyFeeders = 0;
  const untrackedFeederProviderIds: string[] = [];
  for (const resolved of read.feeders) {
    const figures = feeders.find((feeder) => feeder.rank === resolved.rank);
    if (figures === undefined) throw new Error("role_target_feeder_unknown");
    if (resolved.marketCompanyId === null) {
      if (resolved.unresolved === "untracked") {
        untrackedFeeders += 1;
        if (figures.providerCompanyId !== null) {
          untrackedFeederProviderIds.push(figures.providerCompanyId);
        }
      } else {
        nameOnlyFeeders += 1;
      }
      continue;
    }
    addSource(resolved.marketCompanyId, "feeder");
    if (!feederOf.has(resolved.marketCompanyId)) {
      feederOf.set(resolved.marketCompanyId, {
        earlyJoinerCount: figures.earlyJoinerCount,
        earlyJoinerKnownCount: figures.earlyJoinerKnownCount,
        peopleCount: figures.peopleCount,
        providerCompanyId: figures.providerCompanyId,
        rank: figures.rank,
        shareBp: figures.shareBp,
      });
    }
  }
  for (const id of read.industry) addSource(id, "industry");

  const candidates: RoleTargetCandidate[] = [];
  for (const [id, found] of sources) {
    const company = companies.get(id);
    if (company === undefined) throw new Error("role_target_company_unknown");
    candidates.push(
      Object.freeze({
        companyName: company.name,
        exclusion: company.exclusion,
        feeder: feederOf.get(id) ?? null,
        marketCompanyId: id,
        namedOrdinal: namedOrdinal.get(id) ?? null,
        sources: Object.freeze(
          [...found].sort(
            (left, right) => sourceOrder(left) - sourceOrder(right),
          ),
        ),
      }),
    );
  }

  const today = dependencies.now().toISOString().slice(0, 10);
  const days = roleTargetStageDays(today);
  const ids = candidates.map((candidate) => candidate.marketCompanyId);
  const openness = new Map<string, MarketOpennessForFunction>();
  const histories = new Map<string, MarketCompanyAsOfHistory>();
  let outcomes: Parameters<typeof rankRoleTargets>[0]["outcomes"] = null;
  if (ids.length > 0) {
    const opennessRead = await loadMarketOpennessForFunction(doors, {
      functionKey,
      marketCompanyIds: ids,
    });
    if (opennessRead.outcome !== "loaded") {
      throw new Error("role_target_openness_refused");
    }
    for (const company of opennessRead.companies) {
      openness.set(company.marketCompanyId.toLowerCase(), company);
    }
    const loaded = await doors.loadMarketCompanyAsOfHistories({
      pairs: ids.flatMap((marketCompanyId) => [
        { functionKey: null, marketCompanyId, on: days.today },
        { functionKey: null, marketCompanyId, on: days.twelveMonthsAgo },
      ]),
    });
    if (loaded.outcome !== "loaded") {
      throw new Error("role_target_history_refused");
    }
    for (const history of loaded.histories) {
      histories.set(history.marketCompanyId.toLowerCase(), history);
    }
    if (ids.some((id) => !histories.has(id))) {
      throw new Error("role_target_history_missing");
    }
    const stats = await outcomeStats.forRole({
      marketCompanyIds: ids,
      roleId: command.roleId,
    });
    if (stats.outcome === "available") {
      outcomes = {
        byCompany: new Map(
          stats.companies.map((company) => [
            company.marketCompanyId.toLowerCase(),
            {
              cplApproved: company.cplApproved,
              rateBasisPoints: company.cplApprovalRateBasisPoints,
              reviewed: company.reviewed,
            },
          ]),
        ),
        kindBasis: stats.kindBasis,
        scope: stats.scope,
      };
    }
  }
  const inputs = {
    asOfSettings,
    brief: {
      clientStage: brief.brief.clientStage,
      fingerprint: brief.brief.fingerprint,
      functionKey,
    },
    candidates,
    counts: {
      industryTruncated: read.industryTruncated ? 1 : 0,
      nameOnlyFeeders,
      namedOverflow: named.overflow,
      unresolvedNamed,
      untrackedFeeders,
    },
    histories,
    openness,
    outcomes,
    settings,
    study,
    today,
    untrackedFeederProviderIds,
  };
  const ranking = rankRoleTargets(inputs);
  const inputsFingerprint = await roleTargetInputsFingerprint(inputs);
  const published = await doors.publishRoleTargetRecommendations({
    correlationId: command.correlationId,
    kind: "ranked",
    policyVersionId: state.settings.policyVersionId,
    requestIds: state.pendingRequestIds,
    retriggersSeen: state.retriggersSeen,
    roleId: command.roleId,
    set: publishedSetOf(ranking, {
      briefFingerprint: brief.brief.fingerprint,
      functionKey,
      inputsFingerprint,
      studyId: study?.studyId ?? null,
      untrackedFeederProviderIds,
    }),
  });
  if (published.outcome !== "stored" && published.outcome !== "unchanged") {
    throw new Error("role_target_publish_refused");
  }
  const excluded =
    ranking.exclusions.client +
    ranking.exclusions.roleExclusion +
    ranking.exclusions.aboveClient;
  return Object.freeze({
    counts: Object.freeze({
      candidates: candidates.length,
      entries: ranking.entries.length,
      excluded,
      unavailableForAll: ranking.unavailableParts.length,
    }),
    followUpRequested: published.followUpRequested,
    outcome: published.outcome,
    setId: published.setId,
    setNumber: published.setNumber,
    settledCount: published.settledCount,
  });
}

// ---------------------------------------------------------------------------
// The sweep: which Roles need a ranking
// ---------------------------------------------------------------------------

export type RoleTargetSweepCounts = Readonly<{
  scanned: number;
  listed: number;
  /** Roles whose request is already pending, so nothing was asked. */
  pending: number;
  notReady: number;
  roleNotFound: number;
  /** Roles with a set and no reason for another. */
  current: number;
  requested: Readonly<Record<RoleTargetAutoRequestReason, number>>;
  alreadyPending: number;
  refused: number;
  opennessChecked: number;
}>;

export type RoleTargetSweepResult = Readonly<{
  /** `busy`: another run holds the walk, and nothing was read. */
  outcome: "walked" | "busy";
  /**
   * Whether the cursor moved past the window: `advanced`, or `stale` when another run had moved it since the
   * window was read and `busy` when another run held it. A cursor that did not move is read from again.
   */
  cursor: RoleTargetWalkAdvanceOutcome | "not_read";
  /** The walk reached the last Role and the cursor went back to the start. */
  lapEnded: boolean;
  counts: RoleTargetSweepCounts;
}>;

const emptyRequested: Readonly<Record<RoleTargetAutoRequestReason, number>> =
  Object.freeze({
    brief_changed: 0,
    feeders_tracked: 0,
    first: 0,
    openness_changed: 0,
    outcomes_changed: 0,
    study_completed: 0,
  });

const emptySweepCounts: RoleTargetSweepCounts = Object.freeze({
  alreadyPending: 0,
  current: 0,
  listed: 0,
  notReady: 0,
  opennessChecked: 0,
  pending: 0,
  refused: 0,
  requested: emptyRequested,
  roleNotFound: 0,
  scanned: 0,
});

/**
 * Whether a listed company's openness moved enough to rebuild: it became or stopped being current, or it is
 * current both times and its score moved by at least the policy's points. A company that was not current
 * and still is not has not moved, whatever state it is in.
 */
function opennessMoved(
  stored: Readonly<{
    opennessState: MarketOpennessState | null;
    opennessScore: number | null;
  }>,
  now: MarketOpennessForFunction,
  changePoints: number,
): boolean {
  const wasCurrent = stored.opennessState === "current";
  const isCurrent = now.state === "current";
  if (wasCurrent !== isCurrent) return true;
  if (!wasCurrent || now.state !== "current") return false;
  return Math.abs(now.score - (stored.opennessScore ?? 0)) >= changePoints;
}

/**
 * Reads the next window of Roles from the walk the database keeps and asks for a ranking of each active Role
 * whose brief is ready and that has a reason for one, the first that holds: it has no set; its brief changed
 * since the set; a newer study exists; a feeder that was untracked is tracked now; it has outcome events
 * newer than the last ranking it was asked for; or a company it lists changed how open it is by the policy's
 * points or whether it is current. A Role with a request already pending is left alone. The key is the Role,
 * the reason and the UTC hour, so repeats within an hour are one request; the door coalesces the rest.
 * Reading a window does not move the cursor: it moves, by compare and set on the key the window was read from,
 * only after every Role in the window was handled, so a step that fails part way reads the same window again
 * on its retry and no Role in it is skipped. A cursor that did not move (another run moved it or holds it) is
 * reported and the next call reads from where it is.
 */
export async function requestDueRoleTargetRankings(
  dependencies: Readonly<{
    doors: Pick<
      RoleTargetWorkerPort,
      | "advanceRoleTargetRankingWalk"
      | "loadRoleTargetRankingState"
      | "requestRoleTargetRanking"
      | "walkRoleTargetRankingRoles"
    > &
      MarketOpennessWorkerPort &
      TalentRoleBriefSource;
    now: () => Date;
  }>,
  command: Readonly<{ correlationId: string }>,
): Promise<RoleTargetSweepResult> {
  const { doors } = dependencies;
  const walked = await doors.walkRoleTargetRankingRoles({
    limit: roleTargetWatchPageSize,
  });
  if (walked.outcome === "busy") {
    return Object.freeze({
      counts: emptySweepCounts,
      cursor: "not_read" as const,
      lapEnded: false,
      outcome: "busy" as const,
    });
  }
  if (walked.outcome === "invalid_request") {
    throw new Error("role_target_walk_refused");
  }
  const requested: Record<RoleTargetAutoRequestReason, number> = {
    ...emptyRequested,
  };
  let pending = 0;
  let notReady = 0;
  let roleNotFound = 0;
  let current = 0;
  let alreadyPending = 0;
  let refused = 0;
  let opennessChecked = 0;

  let changePoints: number | null = null;
  const hour = dependencies.now().toISOString().slice(0, 13);
  for (const role of walked.roles) {
    if (role.pendingRequest) {
      pending += 1;
      continue;
    }
    const brief = await loadTalentRoleBrief(doors, role.roleId);
    if (brief.outcome === "role_not_found") {
      roleNotFound += 1;
      continue;
    }
    if (brief.outcome === "not_ready") {
      notReady += 1;
      continue;
    }
    let reason: RoleTargetAutoRequestReason | null = null;
    const set = role.currentSet;
    if (set === null) {
      reason = "first";
    } else if (set.briefFingerprint !== brief.brief.fingerprint) {
      reason = "brief_changed";
    } else if (
      role.latestStudyId !== null &&
      role.latestStudyId !== set.studyId
    ) {
      reason = "study_completed";
    } else if (role.feedersTracked) {
      reason = "feeders_tracked";
    } else if (
      role.latestOutcomeProjectedAt !== null &&
      (role.lastRankRequestedAt === null ||
        role.latestOutcomeProjectedAt > role.lastRankRequestedAt)
    ) {
      reason = "outcomes_changed";
    } else if (set.listed.length > 0) {
      if (changePoints === null) {
        const state = await doors.loadRoleTargetRankingState({
          roleId: role.roleId,
        });
        if (state.outcome !== "loaded") {
          roleNotFound += 1;
          continue;
        }
        changePoints = roleTargetSettingsFromPolicy(
          state.settings.values,
        ).opennessChangePoints;
      }
      const now = await loadMarketOpennessForFunction(doors, {
        functionKey: set.functionKey,
        marketCompanyIds: set.listed.map((listed) => listed.marketCompanyId),
      });
      if (now.outcome !== "loaded") {
        throw new Error("role_target_sweep_openness_refused");
      }
      opennessChecked += 1;
      const answered = new Map(
        now.companies.map((company) => [
          company.marketCompanyId.toLowerCase(),
          company,
        ]),
      );
      if (
        set.listed.some((listed) => {
          const found = answered.get(listed.marketCompanyId.toLowerCase());
          return (
            found !== undefined &&
            opennessMoved(listed, found, changePoints as number)
          );
        })
      ) {
        reason = "openness_changed";
      }
    }
    if (reason === null) {
      current += 1;
      continue;
    }
    const asked = await doors.requestRoleTargetRanking({
      correlationId: command.correlationId,
      idempotencyKey: `${role.roleId}:${reason}:${hour}`,
      reason,
      roleId: role.roleId,
    });
    switch (asked.outcome) {
      case "requested":
        requested[reason] += 1;
        break;
      case "already_pending":
        alreadyPending += 1;
        break;
      case "role_not_found":
        roleNotFound += 1;
        break;
      case "idempotency_conflict":
      case "invalid_request":
        refused += 1;
        break;
    }
  }
  const advanced = await doors.advanceRoleTargetRankingWalk({
    expectedAfterRoleId: walked.afterRoleId,
    finished: walked.finished,
    nextAfterRoleId: walked.nextAfterRoleId,
    scannedCount: walked.scannedCount,
  });
  if (advanced.outcome === "invalid_request") {
    throw new Error("role_target_walk_advance_refused");
  }
  return Object.freeze({
    counts: Object.freeze({
      alreadyPending,
      current,
      listed: walked.roles.length,
      notReady,
      opennessChecked,
      pending,
      refused,
      requested: Object.freeze(requested),
      roleNotFound,
      scanned: walked.scannedCount,
    }),
    cursor: advanced.outcome,
    lapEnded: walked.finished && advanced.outcome === "advanced",
    outcome: "walked" as const,
  });
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

function withHints(
  set: RoleTargetSetFromDoor | null,
): RoleTargetSetView | null {
  if (set === null) return null;
  return Object.freeze({
    ...set,
    hints: roleTargetSearchHintsSchema.parse(set.hints),
  });
}

export type LoadRoleTargetRecommendationsResult =
  | Readonly<{
      outcome: "loaded";
      set: RoleTargetSetView | null;
      state: RoleTargetRequestState;
    }>
  | Readonly<{ outcome: "role_not_found" | "actor_forbidden" }>;

/** The current set of a Role, with its entries, reasons and hints, and the state of its requests. */
export async function loadRoleTargetRecommendations(
  port: Pick<RoleTargetWorkerPort, "loadRoleTargetRecommendations">,
  roleId: string,
): Promise<LoadRoleTargetRecommendationsResult> {
  if (!isUuid(roleId)) return Object.freeze({ outcome: "role_not_found" });
  const read = await port.loadRoleTargetRecommendations({ roleId });
  if (read.outcome !== "loaded")
    return Object.freeze({ outcome: read.outcome });
  return Object.freeze({
    outcome: "loaded" as const,
    set: withHints(read.set),
    state: read.state,
  });
}

/** The same for an active Member. */
export async function loadRoleTargetRecommendationsForMember(
  port: Pick<RoleTargetMemberPort, "loadRoleTargetRecommendationsForMember">,
  actor: TalentIntelligenceActor,
  roleId: string,
): Promise<LoadRoleTargetRecommendationsResult> {
  if (!isUuid(roleId)) return Object.freeze({ outcome: "role_not_found" });
  const read = await port.loadRoleTargetRecommendationsForMember({
    ...actor,
    roleId,
  });
  if (read.outcome !== "loaded")
    return Object.freeze({ outcome: read.outcome });
  return Object.freeze({
    outcome: "loaded" as const,
    set: withHints(read.set),
    state: read.state,
  });
}

export type LoadRoleTargetRecommendationChangesResult =
  | Readonly<{ outcome: "loaded"; changes: RoleTargetChanges | null }>
  | Readonly<{ outcome: "role_not_found" | "actor_forbidden" }>;

/** How the current set differs from the previous one: entered, left, moved by more places than the policy says. */
export async function loadRoleTargetRecommendationChanges(
  port: Pick<RoleTargetWorkerPort, "loadRoleTargetRecommendationChanges">,
  roleId: string,
): Promise<LoadRoleTargetRecommendationChangesResult> {
  if (!isUuid(roleId)) return Object.freeze({ outcome: "role_not_found" });
  return port.loadRoleTargetRecommendationChanges({ roleId });
}

/** The same for an active Member. */
export async function loadRoleTargetRecommendationChangesForMember(
  port: Pick<
    RoleTargetMemberPort,
    "loadRoleTargetRecommendationChangesForMember"
  >,
  actor: TalentIntelligenceActor,
  roleId: string,
): Promise<LoadRoleTargetRecommendationChangesResult> {
  if (!isUuid(roleId)) return Object.freeze({ outcome: "role_not_found" });
  return port.loadRoleTargetRecommendationChangesForMember({
    ...actor,
    roleId,
  });
}
