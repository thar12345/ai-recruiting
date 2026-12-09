import type { SourcingChecklistEvidence } from "@provena/contracts";

import {
  packPanelResponseSchema,
  packPanelRowSchema,
  type PackPanelResponse,
  type PackPanelRow,
  type PackPanelTab,
} from "@/features/chat/pack-panel-contract";

/**
 * Synthetic pack panel answers for the panel's tests and for the development
 * specimen page. Every id is a fixed placeholder and every person is invented.
 * Each answer is built through the browser's own schema, so a fixture the route
 * could not answer does not compile into a test.
 */
export const packPanelIds = Object.freeze({
  conversation: "00000000-0000-4000-8000-000000000e01",
  pack: "00000000-0000-4000-8000-000000000e02",
  profileSnapshot: "00000000-0000-4000-8000-000000000e05",
  role: "00000000-0000-4000-8000-000000000e03",
  strategyVersion: "00000000-0000-4000-8000-000000000e06",
  thread: "00000000-0000-4000-8000-000000000e04",
  toolCall: "00000000-0000-4000-8000-000000000e07",
  turn: "00000000-0000-4000-8000-000000000e08",
  /** Result ids are 000000000e2n; their Candidacies are 000000000e3n and the
   * review actions they stand on are 000000000e4n. */
  candidacy: (index: number) =>
    `00000000-0000-4000-8000-000000000e3${index.toString(16)}`,
  reviewAction: (index: number) =>
    `00000000-0000-4000-8000-000000000e4${index.toString(16)}`,
  result: (index: number) =>
    `00000000-0000-4000-8000-000000000e2${index.toString(16)}`,
});

export const packPanelRequirements = Object.freeze([
  { id: "payments", label: "Built a payments product", protected: false },
  { id: "tenure", label: "Two years in the current role", protected: false },
  { id: "startup", label: "Early-stage experience", protected: false },
] as const);

const evidenceDetail = Object.freeze({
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
});

type Status = "fail" | "near" | "pass" | "pending_judgement" | "unverified";
type Judgement = Readonly<{
  explanation: string;
  verdict: "met" | "not" | "not_enough_evidence" | "partly";
}> | null;

function evidence(
  requirements: readonly (readonly [string, Status, Judgement])[],
): SourcingChecklistEvidence {
  return {
    closeness: 1,
    evaluatorVersion: 2,
    judgement: { state: "none" },
    profileSchemaVersion: 2,
    provider: "exa",
    requirements: requirements.map(([id, status, judgement]) => ({
      closeness: null,
      evidence: { ...evidenceDetail },
      id,
      judgement,
      status,
    })),
    schemaVersion: 7,
  };
}

const people = [
  ["Ada Lovelace", "Staff Engineer", "Northwind Synthetic", "London"],
  ["Grace Hopper", "Engineering Manager", "Contoso Synthetic", "New York"],
  ["Linus Torvalds", "Principal Engineer", "Fabrikam Synthetic", "Portland"],
  [
    "Margaret Hamilton",
    "Director of Engineering",
    "Adatum Synthetic",
    "Boston",
  ],
  ["Katherine Johnson", "Senior Engineer", "Tailspin Synthetic", "Hampton"],
] as const;

/** A met requirement, one not confirmed and one the person falls short on. */
const mixedEvidence = evidence([
  [
    "payments",
    "pass",
    { explanation: "Owned the card-issuing roadmap.", verdict: "met" },
  ],
  ["tenure", "unverified", null],
  [
    "startup",
    "fail",
    { explanation: "Only worked at established companies.", verdict: "not" },
  ],
]);

const allMetEvidence = evidence([
  ["payments", "pass", { explanation: "Built the ledger.", verdict: "met" }],
  ["tenure", "pass", null],
  ["startup", "pass", null],
]);

export type PackPanelRowOptions = Readonly<{
  band?: "match" | "near_miss";
  decision?: "approve" | "reject";
  evidence?: SourcingChecklistEvidence;
  photoUrl?: string | null;
  reviewable?: boolean;
  /** A decided row the database says can be changed to the other decision. */
  switchable?: boolean;
  unavailableReason?: "suppressed" | null;
}>;

/** Result `index` (1 to 15) as a Sourcing tab card row with its verdicts. */
export function packPanelRowFixture(
  index: number,
  options: PackPanelRowOptions = {},
): PackPanelRow {
  const person = people[(index - 1) % people.length] ?? people[0];
  const band = options.band ?? "match";
  const checklistEvidence =
    options.evidence ?? (band === "match" ? allMetEvidence : mixedEvidence);
  const decided = options.decision !== undefined;
  return packPanelRowSchema.parse({
    alsoIn: null,
    band,
    candidacyId: packPanelIds.candidacy(index),
    checklistEvidence,
    currentCompanyName: person[2],
    currentTitle: person[1],
    decisionSwitch:
      decided && options.switchable === true
        ? {
            action: options.decision,
            candidacyLockVersion: "1",
            reviewActionId: packPanelIds.reviewAction(index),
          }
        : null,
    displayedScore: 90 - index,
    eligibility: "eligible",
    evaluatedScore: 90 - index,
    evaluationKind: "checklist",
    fullName: person[0],
    fullyScored: true,
    headline: `${person[1]} at ${person[2]}`,
    judgementPending: 0,
    linkedinUrl: `https://www.linkedin.com/in/synthetic-${String(index)}`,
    location: person[3],
    matchRank: index,
    matchScore: 90 - index,
    notFullyScored: false,
    photoUrl: options.photoUrl ?? null,
    providerRank: index,
    rankingReason: null,
    resultId: packPanelIds.result(index),
    review: {
      candidacyId: packPanelIds.candidacy(index),
      candidacyLockVersion: "1",
      criteria: [],
      decision: decided
        ? {
            action: options.decision,
            actorDisplayName: "Synthetic Owner",
            actorMemberId: "00000000-0000-4000-8000-000000000b01",
            note: null,
            occurredAt: "2026-11-14T10:00:00.000Z",
            reasonText:
              options.decision === "approve"
                ? "Strong trajectory"
                : "Too senior",
          }
        : null,
      decisionRow: null,
      profile: null,
      profileSnapshotId: packPanelIds.profileSnapshot,
      resultId: packPanelIds.result(index),
      reviewDisposition: decided
        ? options.decision === "approve"
          ? "approved"
          : "rejected"
        : "pending",
      reviewable: options.reviewable ?? !decided,
      strategyVersionId: packPanelIds.strategyVersion,
      unavailableReason: options.unavailableReason ?? null,
    },
    scoringState: null,
    tenure: { averageMonths: 35, currentMonths: 35, employers: 1 },
    tier: 1,
    trajectory: { label: "steady", promotions: 1, spanMonths: 47 },
    verdicts: packPanelRequirements.map((requirement) => {
      const entry = checklistEvidence.requirements.find(
        (candidate) => candidate.id === requirement.id,
      );
      return {
        requirementId: requirement.id,
        verdict:
          entry === undefined || entry.status === "unverified"
            ? "not_confirmed"
            : entry.judgement?.verdict === "not" || entry.status === "fail"
              ? "short"
              : "met",
      };
    }),
  });
}

const reviewRun = Object.freeze({
  approvedCount: 1,
  readyCount: 1,
  rejectedCount: 1,
  rejectionReasons: Object.freeze({
    brain: Object.freeze([]),
    brainVersionId: null,
    standardCatalogVersion: 1,
    standards: Object.freeze([
      "too_senior",
      "too_junior",
      "wrong_industry",
      "tenure_too_long",
      "already_done_exact_role",
    ] as const),
  }),
  roleActive: true,
  roleBrainApproved: true,
  runId: packPanelIds.pack,
  runSuperseded: false,
  undecidedCount: 3,
  unavailableCount: 0,
});

export type PackPanelFixtureOptions = Readonly<{
  approvedCount?: number;
  approvedSuppressedCount?: number;
  bound?: boolean;
  counts?: Partial<PackPanelResponse["counts"]>;
  pagination?: Partial<PackPanelResponse["pagination"]>;
  readOnly?: boolean;
  review?: Partial<PackPanelResponse["review"]>;
  rows?: readonly PackPanelRow[];
  suppressedResultIds?: readonly string[];
  tab?: PackPanelTab;
}>;

/** A pack's tab as the route answers it. The default is Matches with three
 * undecided candidates, one approved and one rejected. */
export function packPanelFixture(
  options: PackPanelFixtureOptions = {},
): PackPanelResponse {
  const tab = options.tab ?? "matches";
  const rowsByTab: Record<PackPanelTab, readonly PackPanelRow[]> = {
    above_budget: [],
    matches: [1, 2, 3].map((index) => packPanelRowFixture(index)),
    near_misses: [4, 5].map((index) =>
      packPanelRowFixture(index, { band: "near_miss" }),
    ),
    previously_seen: [],
    decided: [
      packPanelRowFixture(6, { decision: "approve" }),
      packPanelRowFixture(7, { decision: "reject" }),
    ],
  };
  const rows = options.rows ?? rowsByTab[tab];
  return packPanelResponseSchema.parse({
    asOfUtc: "2026-11-14",
    bound: options.bound ?? true,
    counts: {
      decided: 2,
      matches: 3,
      nearMisses: 2,
      previouslySeen: 0,
      ...options.counts,
    },
    outreach: {
      approvedCount: options.approvedCount ?? 1,
      approvedSuppressedCount: options.approvedSuppressedCount ?? 0,
    },
    packId: packPanelIds.pack,
    pagination: {
      hasNext: false,
      hasPrevious: false,
      page: 1,
      pageSize: 50,
      rangeEnd: rows.length,
      rangeStart: rows.length === 0 ? 0 : 1,
      totalCount: rows.length,
      totalPages: rows.length === 0 ? 0 : 1,
      ...options.pagination,
    },
    readOnly: options.readOnly ?? false,
    requirements: packPanelRequirements,
    review: { ...reviewRun, ...options.review },
    roleId: packPanelIds.role,
    rows,
    run: {
      runNumber: 2,
      source: "exa_search",
      status: "completed",
      threadNumber: 1,
    },
    status: "ok",
    suppressedResultIds: options.suppressedResultIds ?? [],
    tab,
    threadId: packPanelIds.thread,
  });
}
