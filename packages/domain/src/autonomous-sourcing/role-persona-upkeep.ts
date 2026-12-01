/**
 * Keeping a Role's personas up to date before each round: when the persona writer must run again,
 * which persona the Members' decisions retire, and which one has nothing new left to find. The
 * rules are integer arithmetic and take every threshold as an argument, so the database door that
 * applies them reads the numbers from the cycle's pinned policy row and nothing here names one.
 *
 * `private.autonomous_sourcing_role_persona_round_exhausted`,
 * `private.autonomous_sourcing_role_persona_cluster_is_new`,
 * `private.autonomous_sourcing_role_persona_upkeep_trigger` and
 * `private.retire_low_approval_autonomous_sourcing_role_personas` run the same rules in SQL, and
 * `role-persona-upkeep.vectors.json` is executed by both. Each closed list below is also a literal
 * in the upkeep tables' CHECKs and the doors' outcomes;
 * `scripts/database/autonomous-sourcing-role-persona-upkeep-catalogue.test.ts` fails when a literal
 * differs from its value.
 */

/**
 * Why a round's persona run was requested, in the order they are named when several hold. A
 * persona run has one `trigger`, so the first reason that holds decides it; every reason is kept
 * on the upkeep row.
 */
export const autonomousSourcingRolePersonaUpkeepReasons = Object.freeze([
  "first",
  "brief_changed",
  "retire_floor",
  "all_exhausted",
  "feedback",
  "lessons",
  "uncovered_companies",
] as const);
export type AutonomousSourcingRolePersonaUpkeepReason =
  (typeof autonomousSourcingRolePersonaUpkeepReasons)[number];

/** The `trigger` values of a persona run that upkeep may request: a Member's request is not one. */
export const autonomousSourcingRolePersonaUpkeepRunTriggers = Object.freeze([
  "first",
  "brief_changed",
  "feedback",
  "lessons",
] as const);
export type AutonomousSourcingRolePersonaUpkeepRunTrigger =
  (typeof autonomousSourcingRolePersonaUpkeepRunTriggers)[number];

/** The run trigger each reason is recorded as. */
export const autonomousSourcingRolePersonaUpkeepTriggerByReason: Readonly<
  Record<
    AutonomousSourcingRolePersonaUpkeepReason,
    AutonomousSourcingRolePersonaUpkeepRunTrigger
  >
> = Object.freeze({
  all_exhausted: "feedback",
  brief_changed: "brief_changed",
  feedback: "feedback",
  first: "first",
  lessons: "lessons",
  retire_floor: "feedback",
  uncovered_companies: "feedback",
});

/** The trigger of the first reason in the order above, or null when there is none. */
export function primaryAutonomousSourcingRolePersonaUpkeepTrigger(
  reasons: readonly AutonomousSourcingRolePersonaUpkeepReason[],
): AutonomousSourcingRolePersonaUpkeepRunTrigger | null {
  for (const reason of autonomousSourcingRolePersonaUpkeepReasons) {
    if (reasons.includes(reason)) {
      return autonomousSourcingRolePersonaUpkeepTriggerByReason[reason];
    }
  }
  return null;
}

/**
 * What upkeep did with one active persona: left it (`kept`), retired it for low approval,
 * flagged a Member-held one that is below the bar, kept the best of a Role whose personas were all
 * below the bar so it is never left with none (`floor_kept`), or marked it exhausted at its
 * current version.
 */
export const autonomousSourcingRolePersonaUpkeepActions = Object.freeze([
  "kept",
  "retired",
  "flagged",
  "floor_kept",
  "exhausted",
] as const);
export type AutonomousSourcingRolePersonaUpkeepAction =
  (typeof autonomousSourcingRolePersonaUpkeepActions)[number];

export const autonomousSourcingRolePersonaUpkeepDecisions = Object.freeze([
  "reuse",
  "write",
] as const);
export type AutonomousSourcingRolePersonaUpkeepDecision =
  (typeof autonomousSourcingRolePersonaUpkeepDecisions)[number];

/**
 * What came of the persona run a `write` decision asked for: `queued` (a new run), `replayed` (the
 * run this upkeep already asked for) or `run_open` (another run was already writing, so none was
 * linked and the round waits for that one).
 */
export const autonomousSourcingRolePersonaUpkeepRunOutcomes = Object.freeze([
  "queued",
  "replayed",
  "run_open",
] as const);
export type AutonomousSourcingRolePersonaUpkeepRunOutcome =
  (typeof autonomousSourcingRolePersonaUpkeepRunOutcomes)[number];

export const autonomousSourcingRolePersonaUpkeepOutcomes = Object.freeze([
  "applied",
  "replayed",
  "invalid_request",
  "not_found",
  "not_role_personas",
  "role_inactive",
  "cycle_ended",
  "already_planned",
] as const);
export type AutonomousSourcingRolePersonaUpkeepOutcome =
  (typeof autonomousSourcingRolePersonaUpkeepOutcomes)[number];

export const autonomousSourcingPersonaRunFeedbackOutcomes = Object.freeze([
  "loaded",
  "none",
  "not_found",
  "invalid_request",
] as const);
export type AutonomousSourcingPersonaRunFeedbackOutcome =
  (typeof autonomousSourcingPersonaRunFeedbackOutcomes)[number];

export const autonomousSourcingRolePersonaStatsOutcomes = Object.freeze([
  "loaded",
  "actor_forbidden",
  "role_not_found",
  "not_role_personas",
] as const);
export type AutonomousSourcingRolePersonaStatsOutcome =
  (typeof autonomousSourcingRolePersonaStatsOutcomes)[number];

/**
 * The nine numbers of a persona version, each counting a person once: people found (returned by
 * the version's persisted searches), people that passed the code check, the judge's verdicts, and
 * the Members' current decisions. The two sample numbers are decisions on the reject sample, which
 * measures the judge, so they never enter the approval rate or a cluster.
 */
export const autonomousSourcingRolePersonaStatKeys = Object.freeze([
  "found",
  "codePassed",
  "strong",
  "maybe",
  "no",
  "approved",
  "rejected",
  "sampleApproved",
  "sampleRejected",
] as const);
export type AutonomousSourcingRolePersonaStatKey =
  (typeof autonomousSourcingRolePersonaStatKeys)[number];
export type AutonomousSourcingRolePersonaStatNumbers = Readonly<
  Record<AutonomousSourcingRolePersonaStatKey, number>
>;

export type AutonomousSourcingRolePersonaApprovalRule = Readonly<{
  /** The fewest decisions before a persona can be retired. */
  minDecisions: number;
  /** A persona is retired when fewer than this share of its decisions are approvals. */
  maxApprovalPercent: number;
}>;

/**
 * Whether a persona version is below the approval bar. The bar is strict, so 1 approval in 20
 * decisions is exactly 5 percent and is kept at a rule of 5 percent. Sample decisions are not in
 * `approved` or `rejected`.
 */
export function isAutonomousSourcingRolePersonaLowApproval(
  stats: Readonly<{ approved: number; rejected: number }>,
  rule: AutonomousSourcingRolePersonaApprovalRule,
): boolean {
  const decided = stats.approved + stats.rejected;
  return (
    decided >= rule.minDecisions &&
    stats.approved * 100 < rule.maxApprovalPercent * decided
  );
}

export type AutonomousSourcingRolePersonaRetirementInput = Readonly<{
  personaId: string;
  /** A Member keeps this persona: it is flagged below the bar and never retired. */
  held: boolean;
  /** A fixed width UTC time, so that text order is time order. */
  createdAt: string;
  approved: number;
  rejected: number;
}>;

export type AutonomousSourcingRolePersonaRetirementAction = Extract<
  AutonomousSourcingRolePersonaUpkeepAction,
  "kept" | "retired" | "flagged" | "floor_kept"
>;

export type AutonomousSourcingRolePersonaRetirements = Readonly<{
  actions: ReadonlyMap<string, AutonomousSourcingRolePersonaRetirementAction>;
  /** True when the floor kept a persona that the bar alone would have retired. */
  retireFloor: boolean;
}>;

function compareText(left: string, right: string): number {
  if (left < right) return -1;
  return left > right ? 1 : 0;
}

/**
 * The retirements of one round. A persona below the bar is retired, or flagged when a Member holds
 * it. When the bar alone would retire every persona, none is held and none is kept, the Role
 * would be left with none, so the best one stays: the highest approval rate (compared by cross
 * multiplication, no floats), then more decisions, then the newest, then the smallest id. The
 * writer may still drop it by omission in the run the floor forces.
 */
export function decideAutonomousSourcingRolePersonaRetirements(
  personas: readonly AutonomousSourcingRolePersonaRetirementInput[],
  rule: AutonomousSourcingRolePersonaApprovalRule,
): AutonomousSourcingRolePersonaRetirements {
  const actions = new Map<
    string,
    AutonomousSourcingRolePersonaRetirementAction
  >();
  for (const persona of personas) {
    const below = isAutonomousSourcingRolePersonaLowApproval(persona, rule);
    if (!below) actions.set(persona.personaId, "kept");
    else actions.set(persona.personaId, persona.held ? "flagged" : "retired");
  }
  const everyRetired =
    personas.length > 0 &&
    [...actions.values()].every((action) => action === "retired");
  if (!everyRetired) return Object.freeze({ actions, retireFloor: false });

  const decisions = (persona: AutonomousSourcingRolePersonaRetirementInput) =>
    persona.approved + persona.rejected;
  const best = [...personas].sort((left, right) => {
    const rate =
      right.approved * decisions(left) - left.approved * decisions(right);
    if (rate !== 0) return rate;
    const more = decisions(right) - decisions(left);
    if (more !== 0) return more;
    return (
      compareText(right.createdAt, left.createdAt) ||
      compareText(left.personaId, right.personaId)
    );
  })[0]!;
  actions.set(best.personaId, "floor_kept");
  return Object.freeze({ actions, retireFloor: true });
}

export type AutonomousSourcingRolePersonaRoundInput = Readonly<{
  /** The persona's status in its newest earlier round's search plan. */
  planStatus: "planned" | "exhausted" | "not_reached";
  /** Searches that round sent: dispatched at least once. */
  sent: number;
  /** Of those, the ones that persisted. */
  persisted: number;
  /** People the persisted searches stored that were new to the Role. */
  newPeople: number;
  /** Searches of the round still planned or dispatched. */
  unsettled: number;
}>;

/**
 * Whether a persona's newest earlier round left it with nothing new to find: the plan found every
 * pair exhausted, or every search it sent persisted and stored nobody new. A failed, ambiguous or
 * unsettled search is not evidence of anything, and a round the plan never reached is not one.
 */
export function isAutonomousSourcingRolePersonaRoundExhausted(
  round: AutonomousSourcingRolePersonaRoundInput,
): boolean {
  if (round.planStatus === "exhausted") return true;
  return (
    round.planStatus === "planned" &&
    round.unsettled === 0 &&
    round.sent > 0 &&
    round.persisted === round.sent &&
    round.newPeople === 0
  );
}

/**
 * Whether a persona's reject clusters are new since the writer last answered them. A cluster
 * starts a run once, and again only when the version's rejects have grown by the policy minimum
 * since the run that answered it, so a persona the writer keeps does not start a run every round.
 * `answeredTotalRejects` is null when no completed run answered a cluster of this version.
 */
export function isAutonomousSourcingRolePersonaClusterNew(input: {
  clusters: number;
  totalRejects: number;
  answeredTotalRejects: number | null;
  minRejects: number;
}): boolean {
  if (input.clusters === 0) return false;
  return (
    input.answeredTotalRejects === null ||
    input.totalRejects >= input.answeredTotalRejects + input.minRejects
  );
}

export type AutonomousSourcingRolePersonaUpkeepInput = Readonly<{
  activePersonaCount: number;
  /** Whether any persona run of the Role ever completed. */
  hasCompletedRun: boolean;
  briefChanged: boolean;
  lessonsChanged: boolean;
  retireFloor: boolean;
  allExhausted: boolean;
  /** Active, non-held personas whose cluster is new. */
  newClusterCount: number;
  /** Top-pool companies no active persona names and the last run did not report uncovered. */
  newUncoveredCount: number;
}>;

export type AutonomousSourcingRolePersonaUpkeepPlan = Readonly<{
  decision: AutonomousSourcingRolePersonaUpkeepDecision;
  reasons: readonly AutonomousSourcingRolePersonaUpkeepReason[];
  primaryTrigger: AutonomousSourcingRolePersonaUpkeepRunTrigger | null;
}>;

/**
 * Whether the persona writer runs before this round, and why. A round with no reason reuses the
 * current versions and spends nothing.
 */
export function decideAutonomousSourcingRolePersonaUpkeep(
  input: AutonomousSourcingRolePersonaUpkeepInput,
): AutonomousSourcingRolePersonaUpkeepPlan {
  const holds: Readonly<
    Record<AutonomousSourcingRolePersonaUpkeepReason, boolean>
  > = {
    all_exhausted: input.allExhausted,
    brief_changed: input.briefChanged,
    feedback: input.newClusterCount > 0,
    first: input.activePersonaCount === 0 || !input.hasCompletedRun,
    lessons: input.lessonsChanged,
    retire_floor: input.retireFloor,
    uncovered_companies: input.newUncoveredCount > 0,
  };
  const reasons = autonomousSourcingRolePersonaUpkeepReasons.filter(
    (reason) => holds[reason],
  );
  return Object.freeze({
    decision: reasons.length > 0 ? "write" : "reuse",
    primaryTrigger: primaryAutonomousSourcingRolePersonaUpkeepTrigger(reasons),
    reasons: Object.freeze(reasons),
  });
}
