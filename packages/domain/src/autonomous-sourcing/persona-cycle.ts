/**
 * The round of a role_personas Role: the closed lists of the doors that open it, claim it for a step,
 * move it between stages and close it. The round has its own job type, so a claim door can tell a
 * persona round from a per-company one by the job run alone. Each tuple is also a literal in the
 * outcomes of a door in SQL, and `scripts/database/autonomous-sourcing-persona-cycle-catalogue.test.ts`
 * fails when a literal differs from its value.
 */

/** The job run type of a persona round, equal to the id of the function that runs it. */
export const autonomousSourcingPersonaCycleJobType =
  "run-autonomous-sourcing-persona-cycle-v1" as const;

/**
 * What the door that opens a round answers. `replayed` is the same request key with the same Role,
 * brief and trigger; `idempotency_conflict` is the same key with another. The rest are the start
 * blockers of a per-company cycle and the reasons a persona round cannot open.
 */
export const autonomousSourcingPersonaCycleOpenOutcomes = Object.freeze([
  "opened",
  "replayed",
  "idempotency_conflict",
  "invalid_request",
  "role_not_found",
  "not_role_personas",
  "brief_stale",
  "not_enabled",
  "paused",
  "role_inactive",
  "role_brain_not_approved",
  "company_brain_missing",
  "client_stage_unknown",
  "seniority_band_missing",
  "cycle_active",
  "sourcing_search_active",
  "monthly_cap_reached",
  "no_target_companies",
] as const);
export type AutonomousSourcingPersonaCycleOpenOutcome =
  (typeof autonomousSourcingPersonaCycleOpenOutcomes)[number];

/** The claim doors answer as the per-company round's do, so the steps they share read one list. */
export const autonomousSourcingPersonaCycleClaimOutcomes = Object.freeze([
  "claimed",
  "busy",
  "stale",
  "not_found",
] as const);
export type AutonomousSourcingPersonaCycleClaimOutcome =
  (typeof autonomousSourcingPersonaCycleClaimOutcomes)[number];

/** The stages a round is moved to; it starts in `planning`. */
export const autonomousSourcingPersonaCycleStages = Object.freeze([
  "searching",
  "judging",
] as const);
export type AutonomousSourcingPersonaCycleStage =
  (typeof autonomousSourcingPersonaCycleStages)[number];

export const autonomousSourcingPersonaCycleMoveOutcomes = Object.freeze([
  "moved",
  "unchanged",
  "not_planned",
  "invalid_state",
  "stale",
  "not_found",
  "invalid_request",
] as const);
export type AutonomousSourcingPersonaCycleMoveOutcome =
  (typeof autonomousSourcingPersonaCycleMoveOutcomes)[number];

export const autonomousSourcingPersonaCycleFinalizeOutcomes = Object.freeze([
  "completed",
  "replayed",
  "invalid_state",
  "stale",
  "invalid_request",
] as const);
export type AutonomousSourcingPersonaCycleFinalizeOutcome =
  (typeof autonomousSourcingPersonaCycleFinalizeOutcomes)[number];

export const autonomousSourcingPersonaCycleDeadLetterOutcomes = Object.freeze([
  "dead_lettered",
  "replayed",
  "busy",
  "not_found",
] as const);
export type AutonomousSourcingPersonaCycleDeadLetterOutcome =
  (typeof autonomousSourcingPersonaCycleDeadLetterOutcomes)[number];

export const autonomousSourcingCyclePanelOutcomes = Object.freeze([
  "loaded",
  "actor_forbidden",
  "role_not_found",
  "invalid_request",
] as const);
export type AutonomousSourcingCyclePanelOutcome =
  (typeof autonomousSourcingCyclePanelOutcomes)[number];

/**
 * Where the persona writer stands for a round: `writing` while a run of the Role is open, whichever
 * round asked for it; `completed` or `failed` for the newest run the round's own upkeep asked for;
 * `none` when no run exists for it.
 */
export const autonomousSourcingPersonaCycleWriterStates = Object.freeze([
  "none",
  "writing",
  "completed",
  "failed",
] as const);
export type AutonomousSourcingPersonaCycleWriterState =
  (typeof autonomousSourcingPersonaCycleWriterStates)[number];

export const autonomousSourcingPersonaCycleWriterOutcomes = Object.freeze([
  "loaded",
  "not_found",
  "invalid_request",
] as const);
export type AutonomousSourcingPersonaCycleWriterOutcome =
  (typeof autonomousSourcingPersonaCycleWriterOutcomes)[number];

/**
 * The keys of a round's counts, in the order they are written. `dropped` holds one count for each key
 * of `autonomousSourcingPersonaSearchDropCountKeys`, and `personaRun` the writer run of the round or
 * null.
 */
export const autonomousSourcingPersonaCycleCountKeys = Object.freeze([
  "personasUsed",
  "searchesPlanned",
  "searchesSent",
  "searchesNotSent",
  "searchesSkipped",
  "profilesFound",
  "dropped",
  "stored",
  "personaRun",
] as const);
export type AutonomousSourcingPersonaCycleCountKey =
  (typeof autonomousSourcingPersonaCycleCountKeys)[number];
