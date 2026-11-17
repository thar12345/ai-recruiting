import type {
  AgentSourcingActor,
  SourcingPacksPort,
} from "./sourcing-packs.ts";

/**
 * PRO-494. Why a judged person was Hidden. The judge's verdict on each
 * requirement it assessed is kept when it hides someone, so a Member can ask
 * what a search left out. The explanations are model text and follow the profile
 * they were written from; this module's summary reads only the verdict words.
 */

export const sourcingHiddenVerdicts = Object.freeze([
  "met",
  "partly",
  "not",
  "not_enough_evidence",
] as const);
export type SourcingHiddenVerdict = (typeof sourcingHiddenVerdicts)[number];

export const sourcingHiddenVerdictsPageSize = 100;
/** Pages a summary reads: it reports a sample past 2,000 Hidden people. */
export const sourcingHiddenVerdictsMaximumPages = 20;

export type SourcingHiddenRequirementVerdict = Readonly<{
  /** Null once the profile it was written from is redacted. */
  explanation: string | null;
  id: string;
  /** The requirement's label in the run's strategy version, when it has one. */
  label: string | null;
  status: string;
  verdict: SourcingHiddenVerdict;
}>;

export type SourcingHiddenVerdictRow = Readonly<{
  personId: string;
  requirements: readonly SourcingHiddenRequirementVerdict[];
  resultId: string;
}>;

export type LoadSourcingRunHiddenVerdictsCommand = AgentSourcingActor &
  Readonly<{
    afterResultId: string | null;
    limit: number;
    roleId: string;
    runId: string;
  }>;

export type LoadSourcingRunHiddenVerdictsOutcome =
  | Readonly<{
      hasNext: boolean;
      hiddenCount: number;
      outcome: "loaded";
      rows: readonly SourcingHiddenVerdictRow[];
    }>
  | Readonly<{ outcome: "actor_forbidden" | "run_not_found" }>;

export interface SourcingHiddenVerdictsPort {
  loadSourcingRunHiddenVerdicts(
    command: LoadSourcingRunHiddenVerdictsCommand,
  ): Promise<LoadSourcingRunHiddenVerdictsOutcome>;
}

export type SourcingHiddenVerdictsError =
  | Readonly<{ code: "sourcing_hidden_verdicts_forbidden"; kind: "forbidden" }>
  | Readonly<{ code: "sourcing_hidden_verdicts_not_found"; kind: "not_found" }>
  | Readonly<{ code: "sourcing_hidden_verdicts_not_ready"; kind: "conflict" }>
  | Readonly<{
      code: "sourcing_hidden_verdicts_unavailable";
      kind: "unavailable";
    }>;

const forbidden = Object.freeze({
  code: "sourcing_hidden_verdicts_forbidden",
  kind: "forbidden",
} as const);
const notFound = Object.freeze({
  code: "sourcing_hidden_verdicts_not_found",
  kind: "not_found",
} as const);
const notReady = Object.freeze({
  code: "sourcing_hidden_verdicts_not_ready",
  kind: "conflict",
} as const);
const unavailable = Object.freeze({
  code: "sourcing_hidden_verdicts_unavailable",
  kind: "unavailable",
} as const);

export type SourcingHiddenRequirementCounts = Readonly<{
  id: string;
  label: string;
  met: number;
  notEnoughEvidence: number;
  notMet: number;
  partly: number;
}>;

export type SourcingHiddenVerdictSummary = Readonly<{
  /** Hidden people whose verdicts were counted. */
  countedPeople: number;
  /** True when the run holds more such people than were counted. */
  countsAreSample: boolean;
  /** Hidden people the run holds verdicts for. */
  hiddenCount: number;
  packId: string;
  /** Requirements that test a protected attribute: counted, never named. */
  protectedRequirementCount: number;
  /** One entry per requirement that does not test a protected attribute, in the pack's order. */
  requirements: readonly SourcingHiddenRequirementCounts[];
  runNumber: number;
}>;

export type LoadSourcingHiddenVerdictSummaryResult =
  | Readonly<{ ok: true; summary: SourcingHiddenVerdictSummary }>
  | Readonly<{ error: SourcingHiddenVerdictsError; ok: false }>;

function failure(error: SourcingHiddenVerdictsError) {
  return Object.freeze({ error, ok: false as const });
}

/**
 * How many of a run's judged Hidden people each requirement hid, by verdict.
 * It reads the run's requirements from its pack, so a requirement that tests a
 * protected attribute is counted and never named, and reads the Hidden people a
 * page at a time. It returns counts only: no person id, no explanation.
 */
export async function loadSourcingHiddenVerdictSummary(
  ports: Pick<SourcingPacksPort, "loadAgentSourcingPacks"> &
    SourcingHiddenVerdictsPort,
  query: AgentSourcingActor & Readonly<{ roleId: string; runId: string }>,
): Promise<LoadSourcingHiddenVerdictSummaryResult> {
  const packs = await ports.loadAgentSourcingPacks({
    actorAuthUserId: query.actorAuthUserId,
    actorMemberId: query.actorMemberId,
    limit: 1,
    roleId: query.roleId,
    runId: query.runId,
  });
  if (packs.outcome === "actor_forbidden") return failure(forbidden);
  if (packs.outcome === "role_not_found" || packs.outcome === "run_not_found")
    return failure(notFound);
  if (packs.outcome !== "loaded") return failure(unavailable);
  const pack = packs.packs[0];
  if (pack?.requirements == null) return failure(unavailable);
  if (!pack.readable) return failure(notReady);

  const visible = pack.requirements.filter(
    (requirement) => !requirement.protected,
  );
  const protectedIds = new Set(
    pack.requirements
      .filter((requirement) => requirement.protected)
      .map((requirement) => requirement.id),
  );
  const counts = new Map(
    visible.map((requirement) => [
      requirement.id,
      { met: 0, notEnoughEvidence: 0, notMet: 0, partly: 0 },
    ]),
  );

  let afterResultId: string | null = null;
  let countedPeople = 0;
  let hiddenCount = 0;
  let hasNext = false;
  for (let page = 0; page < sourcingHiddenVerdictsMaximumPages; page += 1) {
    const read: LoadSourcingRunHiddenVerdictsOutcome =
      await ports.loadSourcingRunHiddenVerdicts({
        actorAuthUserId: query.actorAuthUserId,
        actorMemberId: query.actorMemberId,
        afterResultId,
        limit: sourcingHiddenVerdictsPageSize,
        roleId: query.roleId,
        runId: query.runId,
      });
    if (read.outcome !== "loaded") {
      return failure(read.outcome === "actor_forbidden" ? forbidden : notFound);
    }
    hiddenCount = read.hiddenCount;
    hasNext = read.hasNext;
    for (const row of read.rows) {
      countedPeople += 1;
      afterResultId = row.resultId;
      for (const requirement of row.requirements) {
        if (protectedIds.has(requirement.id)) continue;
        const entry = counts.get(requirement.id);
        if (entry === undefined) continue;
        if (requirement.verdict === "met") entry.met += 1;
        else if (requirement.verdict === "partly") entry.partly += 1;
        else if (requirement.verdict === "not") entry.notMet += 1;
        else entry.notEnoughEvidence += 1;
      }
    }
    if (!read.hasNext) break;
  }

  return Object.freeze({
    ok: true as const,
    summary: Object.freeze({
      countedPeople,
      countsAreSample: hasNext || countedPeople < hiddenCount,
      hiddenCount,
      packId: pack.runId,
      protectedRequirementCount: protectedIds.size,
      requirements: Object.freeze(
        visible.map((requirement) =>
          Object.freeze({
            id: requirement.id,
            label: requirement.label,
            ...counts.get(requirement.id)!,
          }),
        ),
      ),
      runNumber: pack.runNumber,
    }),
  });
}
