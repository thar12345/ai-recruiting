/**
 * How a Role's autonomous sourcing works. `per_company` is the engine as it ran before: one persona
 * for each target company. `role_personas` writes personas as a kind of person across companies.
 * A Role starts in `per_company`, moves to `role_personas` once, and never moves back; each cycle
 * records the mode it opened in and keeps it. The values are the CHECK of the settings and cycles
 * columns, and `scripts/database/autonomous-sourcing-persona-mode-catalogue.test.ts` fails when a
 * literal in SQL differs from the lists here.
 */
export const autonomousSourcingPersonaModes = [
  "per_company",
  "role_personas",
] as const;
export type AutonomousSourcingPersonaMode =
  (typeof autonomousSourcingPersonaModes)[number];

/**
 * The closed outcomes of `private.move_autonomous_sourcing_to_role_personas`. The application adds
 * `feature_disabled`, its own refusal while the feature gate is off, given before the database is
 * reached.
 */
export const autonomousSourcingPersonaModeMoveOutcomes = [
  "moved",
  "unchanged",
  "replayed",
  "actor_forbidden",
  "invalid_request",
  "role_not_found",
  "cycle_active",
  "target_list_build_active",
  "state_conflict",
  "idempotency_conflict",
] as const;
export type AutonomousSourcingPersonaModeMoveOutcome =
  (typeof autonomousSourcingPersonaModeMoveOutcomes)[number];
