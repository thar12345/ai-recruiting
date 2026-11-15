import type {
  AgentRoleBrief,
  AgentSourcingPackRequirement,
  AgentSourcingPackRow,
  AgentSourcingResultRow,
  LoadSourcingRunResultsPagePortResult,
  SourcingChecklistEvidence,
  SourcingRunResultRow,
} from "@provena/application";
import type { PartialCalendarDate } from "@provena/domain";

import { testUuid } from "./clock.ts";

export type AgentToolFakeRequirementStatus =
  "fail" | "near" | "pass" | "pending_judgement" | "unverified";

export type AgentToolFakeJudgement = Readonly<{
  explanation: string;
  verdict: "met" | "not" | "not_enough_evidence" | "partly";
}>;

export type AgentToolFakePosition = Readonly<{
  current: boolean;
  employerName: string | null;
  endDate: PartialCalendarDate | null;
  startDate: PartialCalendarDate | null;
  title: string | null;
}>;

/** One candidate of a synthetic run: a result row, the person behind it and a saved profile. */
export type AgentToolFakeCandidate = Readonly<{
  band: "match" | "near_miss";
  currentCompanyName: string | null;
  currentTitle: string | null;
  /** A decision already made on the row, which leaves the undecided read. */
  decided?: "approved" | "rejected";
  /** False for a row still awaiting judgement, which carries no evidence. */
  evidenceReady?: boolean;
  fullName: string;
  headline: string | null;
  /** A judge's verdict and reason by requirement id. */
  judged?: Readonly<Record<string, AgentToolFakeJudgement>>;
  linkedinUrl: string | null;
  location: string | null;
  personId: string;
  positions: readonly AgentToolFakePosition[];
  resultId: string;
  /** One status per run requirement, in the run's requirement order. */
  statuses: readonly AgentToolFakeRequirementStatus[];
  /** Suppressed in the Role's Company: the facets door will not offer them. */
  suppressed?: boolean;
}>;

export type AgentToolFakeRun = Readonly<{
  candidates: readonly AgentToolFakeCandidate[];
  createdAt: Date;
  requirements: readonly AgentSourcingPackRequirement[];
  roleId: string;
  runId: string;
  runNumber: number;
  source: "crust_search" | "exa_search";
  status: AgentSourcingPackRow["status"];
  threadId: string;
  threadNumber: number;
  versionId: string;
  /** What the review facets door says of the run itself; all well by default. */
  review?: Readonly<{
    roleActive?: boolean;
    roleBrainApproved?: boolean;
    runSuperseded?: boolean;
  }>;
}>;

type BriefItem = Readonly<{ section: string; text: string }>;

/** The Brain and job description text of one synthetic Role. */
export type AgentToolFakeBrief = Readonly<{
  companyBrainItems: readonly BriefItem[];
  jobDescriptionText: string | null;
  roleBrainItems: readonly BriefItem[];
  roleBrainState: AgentRoleBrief["roleBrain"]["state"];
  roleId: string;
}>;

export const agentSourcingFakeIds = Object.freeze({
  packCompleted: testUuid(9501),
  packRunning: testUuid(9502),
  threadA: testUuid(9511),
  versionA: testUuid(9521),
});

const requirements: readonly AgentSourcingPackRequirement[] = Object.freeze([
  {
    id: "held-the-role",
    label: "Held the role for two years",
    protected: false,
  },
  { id: "early-career", label: "Early career builder", protected: true },
  { id: "payments", label: "Payments depth", protected: false },
]);

function candidate(
  seed: number,
  overrides: Partial<AgentToolFakeCandidate> &
    Pick<AgentToolFakeCandidate, "band" | "fullName" | "statuses">,
): AgentToolFakeCandidate {
  const positions: readonly AgentToolFakePosition[] = [
    {
      current: true,
      employerName: "Northwind Synthetic",
      endDate: null,
      startDate: { precision: "month", value: "2025-03" },
      title: "Staff Engineer",
    },
    {
      current: false,
      employerName: "Earlier Synthetic",
      endDate: { precision: "year", value: "2024" },
      startDate: { precision: "year", value: "2014" },
      title: "Engineer",
    },
  ];
  return Object.freeze({
    currentCompanyName: "Northwind Synthetic",
    currentTitle: "Staff Engineer",
    headline: "Builds ledgers",
    linkedinUrl: null,
    location: "London",
    personId: testUuid(9600 + seed),
    positions,
    resultId: testUuid(9700 + seed),
    ...overrides,
  });
}

const defaultCandidates: readonly AgentToolFakeCandidate[] = Object.freeze([
  candidate(1, {
    band: "match",
    fullName: "Ada Lovelace",
    statuses: ["pass", "pass", "pass"],
  }),
  candidate(2, {
    band: "match",
    fullName: "Grace Hopper",
    statuses: ["pass", "unverified", "pending_judgement"],
  }),
  candidate(3, {
    band: "near_miss",
    fullName: "Linus Torvalds",
    judged: {
      payments: { explanation: "Built the ledger.", verdict: "partly" },
    },
    statuses: ["near", "fail", "near"],
  }),
]);

export const defaultAgentToolFakeRuns: readonly AgentToolFakeRun[] =
  Object.freeze([
    Object.freeze({
      candidates: defaultCandidates,
      createdAt: new Date("2026-11-10T09:00:00.000Z"),
      requirements,
      roleId: testUuid(9201),
      runId: agentSourcingFakeIds.packCompleted,
      runNumber: 2,
      source: "crust_search" as const,
      status: "completed" as const,
      threadId: agentSourcingFakeIds.threadA,
      threadNumber: 1,
      versionId: agentSourcingFakeIds.versionA,
    }),
    Object.freeze({
      candidates: [],
      createdAt: new Date("2026-11-12T09:00:00.000Z"),
      requirements,
      roleId: testUuid(9201),
      runId: agentSourcingFakeIds.packRunning,
      runNumber: 3,
      source: "exa_search" as const,
      status: "running" as const,
      threadId: agentSourcingFakeIds.threadA,
      threadNumber: 1,
      versionId: agentSourcingFakeIds.versionA,
    }),
  ]);

/**
 * A finished Exa search of the Role in the fake workspace's thread: the newest
 * pack Find more would continue. It is not among the default runs, so a test
 * that wants it adds it beside them and names it in the workspace's latest run.
 */
export const agentToolFakeFindMoreRun: AgentToolFakeRun = Object.freeze({
  candidates: defaultCandidates,
  createdAt: new Date("2026-11-13T09:00:00.000Z"),
  requirements,
  roleId: testUuid(9201),
  runId: testUuid(9504),
  runNumber: 4,
  source: "exa_search" as const,
  status: "completed" as const,
  threadId: testUuid(9501),
  threadNumber: 2,
  versionId: testUuid(9502),
});

export const defaultAgentToolFakeBriefs: readonly AgentToolFakeBrief[] =
  Object.freeze([
    Object.freeze({
      companyBrainItems: [
        {
          section: "what_they_do",
          text: "Builds payments tools for finance teams.",
        },
        { section: "selling_point", text: "Series B with strong growth." },
      ],
      jobDescriptionText:
        "Lead the payments platform. Own reliability and the ledger.",
      roleBrainItems: [
        { section: "must_have", text: "Led a payments or ledger team." },
        { section: "anti_pattern", text: "Agency recruiters only." },
      ],
      roleBrainState: "approved" as const,
      roleId: testUuid(9201),
    }),
  ]);

const requirementDetail = {
  ageBasis: null,
  companyHeadcount: null,
  companyRoundOn: null,
  companyStage: null,
  definitionId: null,
  employer: null,
  estimatedAge: null,
  graduationYear: null,
  growthMeasured: null,
  growthPctPerYear: null,
  inferredGender: null,
  months: null,
  promotions: null,
  stageMeasured: null,
  truncated: null,
  years: null,
} as const;

/** The stored evidence of a row, or null for a row still awaiting judgement. */
export function fakeChecklistEvidence(
  run: AgentToolFakeRun,
  row: AgentToolFakeCandidate,
): SourcingChecklistEvidence | null {
  if (row.evidenceReady === false) return null;
  return {
    closeness: 1,
    evaluatorVersion: 2,
    judgement: { state: "none" },
    profileSchemaVersion: 2,
    provider: "exa",
    requirements: run.requirements.map((requirement, position) => ({
      closeness: null,
      evidence: requirementDetail,
      id: requirement.id,
      judgement: row.judged?.[requirement.id] ?? null,
      status: row.statuses[position] ?? "unverified",
    })),
    schemaVersion: 7,
  };
}

export function fakePackRow(
  run: AgentToolFakeRun,
  withRequirements: boolean,
): AgentSourcingPackRow {
  return {
    createdAt: run.createdAt,
    matchCount: run.candidates.filter((row) => row.band === "match").length,
    nearMissCount: run.candidates.filter((row) => row.band === "near_miss")
      .length,
    readable: run.status === "completed" || run.status === "evaluating",
    requirements: withRequirements ? run.requirements : null,
    runId: run.runId,
    runNumber: run.runNumber,
    source: run.source,
    status: run.status,
    strategyId: run.threadId,
    strategyVersionId: run.versionId,
    threadNumber: run.threadNumber,
  };
}

export function fakeResultRows(
  run: AgentToolFakeRun,
  resultIds: readonly string[],
): readonly AgentSourcingResultRow[] {
  const wanted = new Set(resultIds.map((id) => id.toLowerCase()));
  return run.candidates
    .filter((row) => wanted.has(row.resultId.toLowerCase()))
    .map((row) => ({
      band: row.band,
      checklistEvidence: fakeChecklistEvidence(run, row),
      personId: row.personId,
      resultId: row.resultId,
    }));
}

/** The results page's own row shape, with the person's name and links on it. */
function pageRow(
  run: AgentToolFakeRun,
  row: AgentToolFakeCandidate,
  rank: number,
): SourcingRunResultRow {
  return {
    alsoIn: null,
    band: row.band,
    candidacyId: null,
    checklistEvidence: fakeChecklistEvidence(run, row),
    currentCompanyName: row.currentCompanyName,
    currentTitle: row.currentTitle,
    displayedScore: null,
    eligibility: "eligible",
    evaluatedScore: null,
    evaluationKind: "checklist",
    fullName: row.fullName,
    fullyScored: row.evidenceReady !== false,
    headline: row.headline,
    linkedinUrl: row.linkedinUrl,
    matchRank: rank,
    matchScore: null,
    notFullyScored: false,
    providerRank: rank,
    rankingReason: null,
    resultId: row.resultId,
    scoringState: null,
    signalScores: {
      criteria: [],
      facts: {
        tenure: { averageMonths: null, currentMonths: null, employers: 0 },
        trajectory: { label: "unknown", promotions: 0, spanMonths: null },
      },
      judgementPending: 0,
      schemaVersion: 1,
    } as unknown as SourcingRunResultRow["signalScores"],
    tier: null,
  };
}

export function fakeResultsPage(
  run: AgentToolFakeRun,
  query: Readonly<{
    band?: "all" | "match" | "near_miss" | undefined;
    page: number;
    pageSize: 25 | 50 | 100;
    review?: "all" | "approved" | "rejected" | "undecided" | undefined;
  }>,
): LoadSourcingRunResultsPagePortResult {
  const banded = run.candidates.filter(
    (row) =>
      (query.band === undefined ||
        query.band === "all" ||
        row.band === query.band) &&
      (query.review === undefined ||
        query.review === "all" ||
        (query.review === "undecided"
          ? row.decided === undefined
          : row.decided === query.review)),
  );
  const start = (query.page - 1) * query.pageSize;
  const rows = banded
    .slice(start, start + query.pageSize)
    .map((row, offset) => pageRow(run, row, start + offset + 1));
  const matchCount = run.candidates.filter(
    (row) => row.band === "match",
  ).length;
  const nearMissCount = run.candidates.length - matchCount;
  return {
    companyOptions: [],
    outcome: "loaded",
    pagination: {
      hasNext: start + rows.length < banded.length,
      hasPrevious: query.page > 1,
      page: query.page,
      pageSize: query.pageSize,
      rangeEnd: start + rows.length,
      rangeStart: rows.length === 0 ? 0 : start + 1,
      totalCount: banded.length,
      totalPages: Math.ceil(banded.length / query.pageSize),
    },
    rows,
    run: {
      batchSize: 100,
      completedAt: null,
      createdAt: run.createdAt,
      eligibleCount: run.candidates.length,
      evaluationJobId: null,
      failureCode: null,
      hiddenCount: 0,
      id: run.runId,
      judgementCriteriaCount: 0,
      kind: "checklist",
      matchCount,
      missingCount: 0,
      nearMissCount,
      netNewCount: run.candidates.length,
      pendingJudgementCount: 0,
      requestedByName: null,
      returnedCount: run.candidates.length,
      runNumber: run.runNumber,
      scoredCount: run.candidates.length,
      source: run.source,
      status: run.status,
    },
  };
}
