/**
 * PRO-583. The agent's read of a Role's candidate packs. A pack is one of the
 * Role's checklist search runs: there is no pack table and no copy of a run's
 * results, so a pack is always drawn from what the Sourcing tab reads. The
 * candidates and bands come from the results page with the same query the tab
 * sends (`sourcingCardsBandQuery`), the people behind them from a narrow web
 * door, and each requirement is reduced to Met, Not confirmed or Short.
 *
 * Nothing here returns evidence values. A candidate keeps its id, person id,
 * initials, band and one verdict per requirement; the saved profile is read for
 * one candidate at a time and kept apart.
 */

import {
  sourcingRequirementVerdicts,
  type SourcingRequirementVerdict,
  type SourcingResultsBandFilter,
  type SourcingResultsPageSize,
} from "@provena/contracts";
import { candidateCareerFigures } from "@provena/domain";

import { isUuid } from "./agent-conversation.ts";
import type { SourcingCardProfilesPort } from "./sourcing-card-profiles.ts";
import {
  sourcingReviewFacetsMaximumResultIds,
  type SourcingReviewFacetsPort,
  type SourcingReviewFacetsRow,
} from "./sourcing-review-facets.ts";
import {
  loadSourcingRunResultsPage,
  type SourcingChecklistEvidence,
  type SourcingRunPort,
  type SourcingRunResultRow,
  type SourcingRunResultsPageCommand,
} from "./sourcing-run.ts";

export { sourcingRequirementVerdicts, type SourcingRequirementVerdict };

type EvidenceRequirement = SourcingChecklistEvidence["requirements"][number];

/**
 * One requirement's verdict from its stored status and, for a judged
 * requirement, the judge's own verdict. A met requirement is Met. One nobody
 * could settle (unverified, still being judged, or not enough evidence) is Not
 * confirmed. One the person came close to or missed (near, fail, partly, not)
 * is Short. A judged requirement's status is derived from its verdict, so the
 * two agree; the verdict wins when both are present.
 */
export function sourcingRequirementVerdict(
  status: EvidenceRequirement["status"],
  judgement: NonNullable<EvidenceRequirement["judgement"]>["verdict"] | null,
): SourcingRequirementVerdict {
  if (judgement !== null) {
    switch (judgement) {
      case "met":
        return "met";
      case "not_enough_evidence":
        return "not_confirmed";
      case "partly":
      case "not":
        return "short";
    }
  }
  switch (status) {
    case "pass":
      return "met";
    case "unverified":
    case "pending_judgement":
      return "not_confirmed";
    case "near":
    case "fail":
      return "short";
  }
}

/**
 * The query the Sourcing tab's cards send for one band of a run, so the tab and
 * the agent read the same rows: every other filter is off and the page is the
 * one asked for, of the given size. The pack panel adds the decision filter to
 * read the undecided, approved or rejected rows of a tab.
 */
export function sourcingCardsBandQuery(
  band: SourcingResultsBandFilter,
  page: number,
  pageSize: SourcingResultsPageSize,
  review: SourcingRunResultsPageCommand["review"] = "all",
) {
  return Object.freeze({
    band,
    company: null,
    page,
    pageSize,
    review,
    score: "all" as const,
    tier: "all" as const,
  });
}

/** Up to two capital letters: the first letters of the first and last name. */
export function candidateInitials(fullName: string): string {
  const letters = fullName
    .split(/\s+/u)
    .filter((word) => word !== "")
    .map((word) => [...word][0]?.toLocaleUpperCase() ?? "");
  if (letters.length === 0) return "?";
  const first = letters[0] ?? "";
  const last = letters.length > 1 ? (letters[letters.length - 1] ?? "") : "";
  return `${first}${last}`;
}

export const agentSourcingRunStatuses = Object.freeze([
  "queued",
  "running",
  "evaluating",
  "partially_completed",
  "completed",
  "failed",
] as const);
export type AgentSourcingRunStatus = (typeof agentSourcingRunStatuses)[number];

export type AgentSourcingActor = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
}>;

export const agentSourcingPacksMaximumLimit = 20;
export const agentSourcingResultsMaximumResultIds = 100;
/** Candidates of one band a pack carries: the widest page that fits both
 * bands inside the results door's 100 ids. */
export const sourcingPackBandPageSize = 50;

export type AgentSourcingPackRequirement = Readonly<{
  id: string;
  label: string;
  protected: boolean;
}>;

export type AgentSourcingPackRow = Readonly<{
  createdAt: Date;
  matchCount: number;
  nearMissCount: number;
  readable: boolean;
  /** Only when one run was asked for. */
  requirements: readonly AgentSourcingPackRequirement[] | null;
  runId: string;
  runNumber: number;
  source: "crust_search" | "exa_search";
  status: AgentSourcingRunStatus;
  strategyId: string;
  strategyVersionId: string;
  threadNumber: number;
}>;

export type AgentSourcingPacksCommand = AgentSourcingActor &
  Readonly<{
    limit: number;
    roleId: string;
    runId: string | null;
  }>;

export type AgentSourcingPacksOutcome =
  | Readonly<{
      outcome: "loaded";
      packs: readonly AgentSourcingPackRow[];
      totalCount: number;
    }>
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "invalid_request"
        | "role_not_found"
        | "run_not_found";
    }>;

export type AgentSourcingResultRow = Readonly<{
  band: "match" | "near_miss";
  checklistEvidence: SourcingChecklistEvidence | null;
  personId: string;
  resultId: string;
}>;

export type AgentSourcingResultsCommand = AgentSourcingActor &
  Readonly<{
    resultIds: readonly string[];
    roleId: string;
    runId: string;
  }>;

export type AgentSourcingResultsOutcome =
  | Readonly<{ outcome: "loaded"; rows: readonly AgentSourcingResultRow[] }>
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "invalid_request"
        | "role_not_found"
        | "run_not_found";
    }>;

export interface SourcingPacksPort {
  loadAgentSourcingPacks(
    command: AgentSourcingPacksCommand,
  ): Promise<AgentSourcingPacksOutcome>;
  loadAgentSourcingResults(
    command: AgentSourcingResultsCommand,
  ): Promise<AgentSourcingResultsOutcome>;
}

export type AgentPackSuppressionCommand = AgentSourcingActor &
  Readonly<{
    resultIds: readonly string[];
    roleId: string;
    runId: string;
  }>;

export type AgentPackSuppressionOutcome =
  | Readonly<{
      outcome: "loaded";
      /** Approved results of the run whose person is suppressed now. */
      approvedSuppressedCount: number;
      /** The run's approved results. */
      approvedCount: number;
      /** Which of the asked results hide a suppressed person. */
      suppressedResultIds: readonly string[];
    }>
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "invalid_request"
        | "role_not_found"
        | "run_not_found";
    }>;

/**
 * Live suppression for a pack, kept apart from `SourcingPacksPort` because only
 * the pack panel reads it: the review facets door reports suppression for an
 * undecided candidate alone, and the panel must also label a candidate who was
 * approved and suppressed afterwards.
 */
export interface AgentPackSuppressionPort {
  loadAgentPackSuppression(
    command: AgentPackSuppressionCommand,
  ): Promise<AgentPackSuppressionOutcome>;
}

export type SourcingPackSummary = Readonly<{
  createdAt: Date;
  matches: number;
  nearMisses: number;
  packId: string;
  readable: boolean;
  runNumber: number;
  source: "crust_search" | "exa_search";
  status: AgentSourcingRunStatus;
  threadId: string;
  threadNumber: number;
}>;

type PackError =
  | Readonly<{
      code: "sourcing_pack_forbidden";
      kind: "forbidden";
    }>
  | Readonly<{
      code: "sourcing_pack_not_found";
      kind: "not_found";
    }>
  | Readonly<{
      code: "sourcing_pack_not_ready";
      kind: "conflict";
    }>
  | Readonly<{
      code: "sourcing_pack_unavailable";
      kind: "unavailable";
    }>;

export type ListSourcingPacksResult =
  | Readonly<{
      ok: true;
      packs: readonly SourcingPackSummary[];
      total: number;
    }>
  | Readonly<{ error: PackError; ok: false }>;

const forbidden = Object.freeze({
  code: "sourcing_pack_forbidden",
  kind: "forbidden",
} as const);
const notFound = Object.freeze({
  code: "sourcing_pack_not_found",
  kind: "not_found",
} as const);
const notReady = Object.freeze({
  code: "sourcing_pack_not_ready",
  kind: "conflict",
} as const);
const unavailable = Object.freeze({
  code: "sourcing_pack_unavailable",
  kind: "unavailable",
} as const);

function failure(error: PackError): Readonly<{ error: PackError; ok: false }> {
  return Object.freeze({ error, ok: false as const });
}

/** A door outcome that is not `loaded`, as the error a caller maps. */
function refusalOf(
  outcome:
    "actor_forbidden" | "invalid_request" | "role_not_found" | "run_not_found",
): PackError {
  switch (outcome) {
    case "actor_forbidden":
      return forbidden;
    case "role_not_found":
    case "run_not_found":
      return notFound;
    case "invalid_request":
      return unavailable;
  }
}

function summaryOf(pack: AgentSourcingPackRow): SourcingPackSummary {
  return Object.freeze({
    createdAt: pack.createdAt,
    matches: pack.matchCount,
    nearMisses: pack.nearMissCount,
    packId: pack.runId,
    readable: pack.readable,
    runNumber: pack.runNumber,
    source: pack.source,
    status: pack.status,
    threadId: pack.strategyId,
    threadNumber: pack.threadNumber,
  });
}

/** The Role's packs, newest run first, at most `limit`. */
export async function listSourcingPacks(
  port: Pick<SourcingPacksPort, "loadAgentSourcingPacks">,
  query: AgentSourcingActor & Readonly<{ limit: number; roleId: string }>,
): Promise<ListSourcingPacksResult> {
  const result = await port.loadAgentSourcingPacks({
    actorAuthUserId: query.actorAuthUserId,
    actorMemberId: query.actorMemberId,
    limit: query.limit,
    roleId: query.roleId,
    runId: null,
  });
  if (result.outcome !== "loaded") return failure(refusalOf(result.outcome));
  return Object.freeze({
    ok: true as const,
    packs: Object.freeze(result.packs.map(summaryOf)),
    total: result.totalCount,
  });
}

export type SourcingPackFrame = SourcingPackSummary &
  Readonly<{ requirements: readonly AgentSourcingPackRequirement[] }>;

export type LoadSourcingPackFrameResult =
  | Readonly<{ ok: true; pack: SourcingPackFrame }>
  | Readonly<{ error: PackError; ok: false }>;

/**
 * One pack without its candidates: its thread, counts, status and requirements.
 * The pack panel reads the candidates itself, a tab at a time, so it asks for
 * the frame alone. A pack still running or failed is not ready, as for the
 * agent.
 */
export async function loadSourcingPackFrame(
  port: Pick<SourcingPacksPort, "loadAgentSourcingPacks">,
  query: AgentSourcingActor & Readonly<{ packId: string; roleId: string }>,
): Promise<LoadSourcingPackFrameResult> {
  const result = await port.loadAgentSourcingPacks({
    actorAuthUserId: query.actorAuthUserId,
    actorMemberId: query.actorMemberId,
    limit: 1,
    roleId: query.roleId,
    runId: query.packId,
  });
  if (result.outcome !== "loaded") return failure(refusalOf(result.outcome));
  const pack = result.packs[0];
  if (pack?.requirements == null) return failure(unavailable);
  if (!pack.readable) return failure(notReady);
  return Object.freeze({
    ok: true as const,
    pack: Object.freeze({
      ...summaryOf(pack),
      requirements: pack.requirements,
    }),
  });
}

export type SourcingPackCandidate = Readonly<{
  band: "match" | "near_miss";
  /** The result row's id: what the Sourcing tab calls a card. */
  candidateId: string;
  initials: string;
  personId: string;
  /** One verdict per pack requirement, in the pack's requirement order. */
  verdicts: readonly SourcingRequirementVerdict[];
}>;

export type SourcingPack = SourcingPackSummary &
  Readonly<{
    matchCandidates: readonly SourcingPackCandidate[];
    nearMissCandidates: readonly SourcingPackCandidate[];
    requirements: readonly AgentSourcingPackRequirement[];
  }>;

export type LoadSourcingPackResult =
  | Readonly<{ ok: true; pack: SourcingPack }>
  | Readonly<{ error: PackError; ok: false }>;

function verdictsOf(
  requirements: readonly AgentSourcingPackRequirement[],
  evidence: SourcingChecklistEvidence | null,
): readonly SourcingRequirementVerdict[] {
  return Object.freeze(
    requirements.map((requirement) => {
      const entry = evidence?.requirements.find(
        (candidate) => candidate.id === requirement.id,
      );
      return entry === undefined
        ? ("not_confirmed" as const)
        : sourcingRequirementVerdict(
            entry.status,
            entry.judgement?.verdict ?? null,
          );
    }),
  );
}

type PackPorts = Pick<SourcingRunPort, "loadSourcingRunResultsPage"> &
  SourcingPacksPort;

type BandRead = Readonly<{
  rows: readonly SourcingRunResultRow[];
  totalCount: number;
}>;

/**
 * One pack: its first fifty Matches and first fifty Near misses, in the order
 * the Sourcing tab lists them, each with a verdict per requirement. A pack
 * whose run the results page cannot read yet is `not_ready`. A row that leaves
 * the page between its read and the person read is dropped rather than named
 * without a person, so every candidate returned has one.
 */
export async function loadSourcingPack(
  ports: PackPorts,
  query: AgentSourcingActor & Readonly<{ packId: string; roleId: string }>,
): Promise<LoadSourcingPackResult> {
  const packs = await ports.loadAgentSourcingPacks({
    actorAuthUserId: query.actorAuthUserId,
    actorMemberId: query.actorMemberId,
    limit: 1,
    roleId: query.roleId,
    runId: query.packId,
  });
  if (packs.outcome !== "loaded") return failure(refusalOf(packs.outcome));
  const row = packs.packs[0];
  if (row?.requirements == null) return failure(unavailable);
  if (!row.readable) return failure(notReady);
  const { requirements } = row;

  const readBand = async (
    band: "match" | "near_miss",
  ): Promise<BandRead | PackError> => {
    const page = await loadSourcingRunResultsPage(ports, {
      actorAuthUserId: query.actorAuthUserId,
      actorMemberId: query.actorMemberId,
      ...sourcingCardsBandQuery(band, 1, sourcingPackBandPageSize),
      roleId: query.roleId,
      runId: row.runId,
      strategyId: row.strategyId,
    });
    if (!page.ok) {
      return page.error.kind === "forbidden" ? forbidden : notFound;
    }
    return Object.freeze({
      rows: page.rows,
      totalCount: page.pagination.totalCount,
    });
  };
  const [matches, nearMisses] = await Promise.all([
    readBand("match"),
    readBand("near_miss"),
  ]);
  if ("code" in matches) return failure(matches);
  if ("code" in nearMisses) return failure(nearMisses);

  const rows = [...matches.rows, ...nearMisses.rows];
  const people = new Map<string, string>();
  if (rows.length > 0) {
    const results = await ports.loadAgentSourcingResults({
      actorAuthUserId: query.actorAuthUserId,
      actorMemberId: query.actorMemberId,
      resultIds: rows.map((candidate) => candidate.resultId),
      roleId: query.roleId,
      runId: row.runId,
    });
    if (results.outcome !== "loaded") {
      return failure(refusalOf(results.outcome));
    }
    for (const result of results.rows) {
      people.set(result.resultId.toLowerCase(), result.personId);
    }
  }

  const candidatesOf = (
    band: "match" | "near_miss",
    bandRows: readonly SourcingRunResultRow[],
  ): readonly SourcingPackCandidate[] =>
    Object.freeze(
      bandRows.flatMap((candidate) => {
        const personId = people.get(candidate.resultId.toLowerCase());
        return personId === undefined
          ? []
          : [
              Object.freeze({
                band,
                candidateId: candidate.resultId,
                initials: candidateInitials(candidate.fullName),
                personId,
                verdicts: verdictsOf(requirements, candidate.checklistEvidence),
              }),
            ];
      }),
    );

  return Object.freeze({
    ok: true as const,
    pack: Object.freeze({
      ...summaryOf(row),
      matchCandidates: candidatesOf("match", matches.rows),
      matches: matches.totalCount,
      nearMissCandidates: candidatesOf("near_miss", nearMisses.rows),
      nearMisses: nearMisses.totalCount,
      requirements,
    }),
  });
}

export type SourcingCandidateRequirement = Readonly<{
  /** The judge's one-sentence reason, for a judged requirement only. */
  explanation: string | null;
  id: string;
  label: string;
  protected: boolean;
  verdict: SourcingRequirementVerdict;
}>;

export type SourcingCandidate = Readonly<{
  band: "match" | "near_miss";
  candidateId: string;
  currentCompanyName: string | null;
  currentTitle: string | null;
  fullName: string;
  headline: string | null;
  location: string | null;
  /** Whole months in the current role at least, from its start date. */
  monthsInCurrentRole: number | null;
  packId: string;
  personId: string;
  requirements: readonly SourcingCandidateRequirement[];
  roleId: string;
  threadId: string;
  /** Whole years since the earliest known start, at least. */
  yearsOfExperience: number | null;
}>;

export type LoadSourcingCandidateResult =
  | Readonly<{ candidate: SourcingCandidate; ok: true }>
  | Readonly<{ error: PackError; ok: false }>;

/**
 * One candidate of a pack: the band and verdicts the pack shows, and the saved
 * profile's face and career figures. The candidate must be one the results page
 * lists for the pack's run.
 */
export async function loadSourcingCandidate(
  ports: PackPorts & SourcingCardProfilesPort,
  query: AgentSourcingActor &
    Readonly<{
      candidateId: string;
      now: Date;
      packId: string;
      roleId: string;
    }>,
): Promise<LoadSourcingCandidateResult> {
  const packs = await ports.loadAgentSourcingPacks({
    actorAuthUserId: query.actorAuthUserId,
    actorMemberId: query.actorMemberId,
    limit: 1,
    roleId: query.roleId,
    runId: query.packId,
  });
  if (packs.outcome !== "loaded") return failure(refusalOf(packs.outcome));
  const pack = packs.packs[0];
  if (pack?.requirements == null) return failure(unavailable);
  if (!pack.readable) return failure(notReady);

  const results = await ports.loadAgentSourcingResults({
    actorAuthUserId: query.actorAuthUserId,
    actorMemberId: query.actorMemberId,
    resultIds: [query.candidateId],
    roleId: query.roleId,
    runId: pack.runId,
  });
  if (results.outcome !== "loaded") return failure(refusalOf(results.outcome));
  const result = results.rows.find(
    (candidate) =>
      candidate.resultId.toLowerCase() === query.candidateId.toLowerCase(),
  );
  if (result === undefined) return failure(notFound);

  const profiles = await ports.loadSourcingCardProfiles({
    actorAuthUserId: query.actorAuthUserId,
    actorMemberId: query.actorMemberId,
    includeProfile: true,
    resultIds: [result.resultId],
    roleId: query.roleId,
    runId: pack.runId,
  });
  if (profiles.outcome === "actor_forbidden") return failure(forbidden);
  if (profiles.outcome !== "loaded") return failure(notFound);
  const saved = profiles.rows.find(
    (candidate) =>
      candidate.resultId.toLowerCase() === result.resultId.toLowerCase(),
  )?.profile;
  if (saved?.status !== "loaded") return failure(unavailable);

  const { profile } = saved;
  const requirements = pack.requirements.map(
    (requirement): SourcingCandidateRequirement => {
      const entry = result.checklistEvidence?.requirements.find(
        (candidate) => candidate.id === requirement.id,
      );
      return Object.freeze({
        explanation: entry?.judgement?.explanation ?? null,
        id: requirement.id,
        label: requirement.label,
        protected: requirement.protected,
        verdict:
          entry === undefined
            ? ("not_confirmed" as const)
            : sourcingRequirementVerdict(
                entry.status,
                entry.judgement?.verdict ?? null,
              ),
      });
    },
  );
  return Object.freeze({
    candidate: Object.freeze({
      band: result.band,
      candidateId: result.resultId,
      currentCompanyName: profile.currentCompanyName,
      currentTitle: profile.currentTitle,
      fullName: profile.fullName,
      headline: profile.headline,
      location: profile.location,
      packId: pack.runId,
      personId: result.personId,
      requirements: Object.freeze(requirements),
      roleId: query.roleId,
      threadId: pack.strategyId,
      ...candidateCareerFigures(saved.profile, query.now),
    }),
    ok: true as const,
  });
}

export type LoadAgentPackSuppressionResult =
  | Readonly<{
      approvedCount: number;
      approvedSuppressedCount: number;
      ok: true;
      suppressedResultIds: readonly string[];
    }>
  | Readonly<{ error: PackError; ok: false }>;

/**
 * Which of a pack's candidates are suppressed now, and how many of the pack's
 * approved candidates are and are not. A refusal maps to the same errors as the
 * other pack reads; a candidate this does not name is never reported.
 */
export async function loadAgentPackSuppression(
  port: AgentPackSuppressionPort,
  query: AgentPackSuppressionCommand,
): Promise<LoadAgentPackSuppressionResult> {
  const result = await port.loadAgentPackSuppression({
    actorAuthUserId: query.actorAuthUserId,
    actorMemberId: query.actorMemberId,
    resultIds: query.resultIds,
    roleId: query.roleId,
    runId: query.runId,
  });
  if (result.outcome !== "loaded") return failure(refusalOf(result.outcome));
  return Object.freeze({
    approvedCount: result.approvedCount,
    approvedSuppressedCount: result.approvedSuppressedCount,
    ok: true as const,
    suppressedResultIds: Object.freeze([...result.suppressedResultIds]),
  });
}

/**
 * PRO-588. The one search thread an agent chat keeps for the Role in its focus,
 * and the brief row its current version was compiled from. Find more reads it to
 * learn that the search still matches the brief, and the feedback read to scope
 * itself to the chat's own search.
 */
export type AgentSourcingThreadCommand = AgentSourcingActor &
  Readonly<{ conversationId: string; roleId: string }>;

export type AgentSourcingThreadRefusal =
  | "actor_forbidden"
  | "invalid_request"
  | "no_thread"
  | "not_found"
  | "role_not_found";

export type AgentSourcingThreadOutcome =
  | Readonly<{
      /** The brief row the current version was built from; null when it has none. */
      currentVersionBriefId: string | null;
      currentVersionId: string | null;
      outcome: "loaded";
      strategyId: string;
    }>
  | Readonly<{ outcome: AgentSourcingThreadRefusal }>;

export interface AgentSourcingThreadPort {
  loadAgentSourcingThread(
    command: AgentSourcingThreadCommand,
  ): Promise<AgentSourcingThreadOutcome>;
}

/**
 * How many decisions came one candidate at a time and how many were confirmed
 * from an agent proposal for several candidates at once. Both count in full;
 * they are kept apart so a bulk confirmation is not read as many judgements.
 */
export type AgentSourcingDecisionCounts = Readonly<{
  agentBatch: number;
  oneByOne: number;
}>;

export type AgentSourcingFeedback = Readonly<{
  /** Role Brain items a rejection cited, with the item's own text. */
  brainReasons: readonly Readonly<{
    counts: AgentSourcingDecisionCounts;
    itemId: string;
    text: string;
  }>[];
  /** Rejections whose reason is the Member's own wording; only counted. */
  customCounts: AgentSourcingDecisionCounts;
  decided: Readonly<{
    approved: AgentSourcingDecisionCounts;
    rejected: AgentSourcingDecisionCounts;
  }>;
  /** The search the counts are for: the one asked for, else the thread's newest. */
  packId: string;
  /** How many searches the counts cover: that search and the ones it continued. */
  runCount: number;
  standardReasons: readonly Readonly<{
    code: string;
    counts: AgentSourcingDecisionCounts;
  }>[];
}>;

export type AgentSourcingFeedbackCommand = AgentSourcingThreadCommand &
  Readonly<{ runId: string | null }>;

export type AgentSourcingFeedbackRefusal =
  | Exclude<AgentSourcingThreadRefusal, "no_thread">
  | "no_search"
  | "run_not_found";

export type AgentSourcingFeedbackOutcome =
  | Readonly<{ feedback: AgentSourcingFeedback; outcome: "loaded" }>
  | Readonly<{ outcome: AgentSourcingFeedbackRefusal }>;

export interface AgentSourcingFeedbackPort {
  loadAgentSourcingFeedback(
    command: AgentSourcingFeedbackCommand,
  ): Promise<AgentSourcingFeedbackOutcome>;
}

function wellFormedThreadQuery(query: AgentSourcingThreadCommand): boolean {
  return (
    isUuid(query.actorMemberId) &&
    isUuid(query.actorAuthUserId) &&
    isUuid(query.conversationId) &&
    isUuid(query.roleId)
  );
}

/** The thread of this chat's search for the Role, or why there is none. */
export async function loadAgentSourcingThread(
  port: AgentSourcingThreadPort,
  query: AgentSourcingThreadCommand,
): Promise<AgentSourcingThreadOutcome> {
  if (!wellFormedThreadQuery(query)) {
    return Object.freeze({ outcome: "invalid_request" as const });
  }
  return port.loadAgentSourcingThread({
    actorAuthUserId: query.actorAuthUserId,
    actorMemberId: query.actorMemberId,
    conversationId: query.conversationId,
    roleId: query.roleId,
  });
}

/**
 * The decisions the Member made on a search of this chat and the searches it
 * continued, as counts of reasons. A run is named only to read an earlier
 * search; none reads the newest.
 */
export async function loadAgentSourcingFeedback(
  port: AgentSourcingFeedbackPort,
  query: AgentSourcingFeedbackCommand,
): Promise<AgentSourcingFeedbackOutcome> {
  if (
    !wellFormedThreadQuery(query) ||
    (query.runId !== null && !isUuid(query.runId))
  ) {
    return Object.freeze({ outcome: "invalid_request" as const });
  }
  return port.loadAgentSourcingFeedback({
    actorAuthUserId: query.actorAuthUserId,
    actorMemberId: query.actorMemberId,
    conversationId: query.conversationId,
    roleId: query.roleId,
    runId: query.runId,
  });
}

/** Rows of one band the decision read considers: the widest results page. */
export const sourcingPackDecisionBandPageSize = 100;

export type SourcingPackDecisionBand = "any" | "match" | "near_miss";

/** What a selection reads of an undecided candidate before it is fenced. */
export type SourcingPackDecisionSelectable = Readonly<{
  band: "match" | "near_miss";
  currentCompanyName: string | null;
  resultId: string;
  /** One verdict per pack requirement, in the pack's requirement order. */
  verdicts: readonly SourcingRequirementVerdict[];
}>;

/**
 * An undecided candidate a decision can be proposed for, with every fence the
 * decision door checks: the Candidacy, the saved profile, the strategy version
 * the run was pinned to and the lock version the decision is bound to.
 */
export type SourcingPackDecisionCandidate = SourcingPackDecisionSelectable &
  Readonly<{
    candidacyId: string;
    candidacyLockVersion: string;
    currentTitle: string | null;
    fullName: string;
    personId: string;
    profileSnapshotId: string;
    reviewDisposition: "pending" | "skipped";
    strategyVersionId: string;
  }>;

/** Candidates a selection named that cannot be decided now, by why. */
export type SourcingPackDecisionLeftOut = Readonly<{
  alreadyDecided: number;
  notReviewable: number;
  suppressed: number;
}>;

export type LoadSourcingPackDecisionCandidatesResult =
  | Readonly<{
      candidates: readonly SourcingPackDecisionCandidate[];
      leftOut: SourcingPackDecisionLeftOut;
      ok: true;
      pack: SourcingPackFrame;
      /** The run's own state, null when nothing was selected to fence. */
      run: Readonly<{
        roleActive: boolean;
        roleBrainApproved: boolean;
        runSuperseded: boolean;
      }> | null;
      /** True when a band holds more undecided candidates than were read. */
      truncated: boolean;
    }>
  | Readonly<{ error: PackError; ok: false }>;

type DecisionPorts = PackPorts & SourcingReviewFacetsPort;

function chunked<T>(
  items: readonly T[],
  size: number,
): readonly (readonly T[])[] {
  const chunks: T[][] = [];
  for (let start = 0; start < items.length; start += size) {
    chunks.push(items.slice(start, start + size));
  }
  return chunks;
}

/**
 * The candidates of a pack a decision can be proposed for. Code reads them the
 * way the Sourcing tab and the pack panel do (the undecided rows of a band, up
 * to a page), keeps the ones `select` names, and fences each with the review
 * facets door: a candidate who is suppressed, already decided or no longer
 * reviewable is counted as left out, never offered. The agent that asked never
 * reads an employer or a name, so `select` is the only place a Member's words
 * about employers are applied.
 */
export async function loadSourcingPackDecisionCandidates(
  ports: DecisionPorts,
  query: AgentSourcingActor &
    Readonly<{
      band: SourcingPackDecisionBand;
      packId: string;
      roleId: string;
      select: (
        candidate: SourcingPackDecisionSelectable,
        requirements: readonly AgentSourcingPackRequirement[],
      ) => boolean;
    }>,
): Promise<LoadSourcingPackDecisionCandidatesResult> {
  const frame = await loadSourcingPackFrame(ports, query);
  if (!frame.ok) return frame;
  const { pack } = frame;
  const actor = {
    actorAuthUserId: query.actorAuthUserId,
    actorMemberId: query.actorMemberId,
  };

  const bands: readonly ("match" | "near_miss")[] =
    query.band === "any" ? ["match", "near_miss"] : [query.band];
  const pages = await Promise.all(
    bands.map((band) =>
      loadSourcingRunResultsPage(ports, {
        ...actor,
        ...sourcingCardsBandQuery(
          band,
          1,
          sourcingPackDecisionBandPageSize,
          "undecided",
        ),
        roleId: query.roleId,
        runId: pack.packId,
        strategyId: pack.threadId,
      }),
    ),
  );
  const rows: {
    band: "match" | "near_miss";
    row: SourcingRunResultRow;
    selectable: SourcingPackDecisionSelectable;
  }[] = [];
  let truncated = false;
  for (const [index, page] of pages.entries()) {
    const band = bands[index];
    if (band === undefined) continue;
    if (!page.ok) {
      return failure(page.error.kind === "forbidden" ? forbidden : notFound);
    }
    truncated ||= page.pagination.totalCount > page.rows.length;
    for (const row of page.rows) {
      const selectable: SourcingPackDecisionSelectable = Object.freeze({
        band,
        currentCompanyName: row.currentCompanyName,
        resultId: row.resultId,
        verdicts: verdictsOf(pack.requirements, row.checklistEvidence),
      });
      if (query.select(selectable, pack.requirements))
        rows.push({ band, row, selectable });
    }
  }

  const noneLeftOut: SourcingPackDecisionLeftOut = Object.freeze({
    alreadyDecided: 0,
    notReviewable: 0,
    suppressed: 0,
  });
  if (rows.length === 0) {
    return Object.freeze({
      candidates: Object.freeze([]),
      leftOut: noneLeftOut,
      ok: true as const,
      pack,
      run: null,
      truncated,
    });
  }

  const facets = new Map<string, SourcingReviewFacetsRow>();
  let run: NonNullable<
    Extract<LoadSourcingPackDecisionCandidatesResult, { ok: true }>["run"]
  > | null = null;
  for (const ids of chunked(
    rows.map(({ row }) => row.resultId),
    sourcingReviewFacetsMaximumResultIds,
  )) {
    const loaded = await ports.loadSourcingRunReviewFacets({
      ...actor,
      includeCriteria: false,
      includeProfiles: false,
      resultIds: ids,
      roleId: query.roleId,
      runId: pack.packId,
    });
    if (loaded.outcome !== "loaded") {
      return failure(
        loaded.outcome === "actor_forbidden"
          ? forbidden
          : loaded.outcome === "invalid_request"
            ? unavailable
            : notFound,
      );
    }
    run = Object.freeze({
      roleActive: loaded.run.roleActive,
      roleBrainApproved: loaded.run.roleBrainApproved,
      runSuperseded: loaded.run.runSuperseded,
    });
    for (const facet of loaded.rows) {
      facets.set(facet.resultId.toLowerCase(), facet);
    }
  }

  let alreadyDecided = 0;
  let notReviewable = 0;
  let suppressed = 0;
  const fenced: {
    band: "match" | "near_miss";
    facet: SourcingReviewFacetsRow;
    row: SourcingRunResultRow;
    selectable: SourcingPackDecisionSelectable;
  }[] = [];
  for (const entry of rows) {
    const facet = facets.get(entry.row.resultId.toLowerCase());
    if (facet === undefined) {
      notReviewable += 1;
    } else if (
      facet.reviewDisposition === "approved" ||
      facet.reviewDisposition === "rejected" ||
      facet.unavailableReason === "already_decided"
    ) {
      alreadyDecided += 1;
    } else if (facet.unavailableReason === "suppressed") {
      suppressed += 1;
    } else if (
      !facet.reviewable ||
      facet.candidacyId === null ||
      facet.candidacyLockVersion === null ||
      (facet.reviewDisposition !== "pending" &&
        facet.reviewDisposition !== "skipped")
    ) {
      notReviewable += 1;
    } else {
      fenced.push({ ...entry, facet });
    }
  }

  // The person behind each candidate names who a decision concerns. A row that
  // leaves the run between the two reads is dropped rather than named without
  // a person.
  const people = new Map<string, string>();
  for (const ids of chunked(
    fenced.map(({ row }) => row.resultId),
    agentSourcingResultsMaximumResultIds,
  )) {
    const results = await ports.loadAgentSourcingResults({
      ...actor,
      resultIds: ids,
      roleId: query.roleId,
      runId: pack.packId,
    });
    if (results.outcome !== "loaded") {
      return failure(refusalOf(results.outcome));
    }
    for (const result of results.rows) {
      people.set(result.resultId.toLowerCase(), result.personId);
    }
  }

  const candidates = fenced.flatMap(({ facet, row, selectable }) => {
    const personId = people.get(row.resultId.toLowerCase());
    if (personId === undefined) {
      notReviewable += 1;
      return [];
    }
    return [
      Object.freeze({
        ...selectable,
        candidacyId: facet.candidacyId ?? "",
        candidacyLockVersion: facet.candidacyLockVersion ?? "",
        currentTitle: row.currentTitle,
        fullName: row.fullName,
        personId,
        profileSnapshotId: facet.profileSnapshotId,
        reviewDisposition: facet.reviewDisposition as "pending" | "skipped",
        strategyVersionId: facet.strategyVersionId,
      }),
    ];
  });

  return Object.freeze({
    candidates: Object.freeze(candidates),
    leftOut: Object.freeze({ alreadyDecided, notReviewable, suppressed }),
    ok: true as const,
    pack,
    run,
    truncated,
  });
}
