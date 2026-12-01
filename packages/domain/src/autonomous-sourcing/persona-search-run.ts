/**
 * Running a role_personas cycle's planned searches: the closed lists of the four worker doors and of
 * the code check that decides which returned profiles are kept. Each tuple is also a literal in SQL,
 * in the CHECKs of the persona searches table and the closed outcomes of its doors.
 * `scripts/database/autonomous-sourcing-persona-search-catalogue.test.ts` fails when a literal
 * differs from its value.
 */

/**
 * Why a returned profile does not fit the persona that asked for it, in the order the code checks
 * run: the first that fails is the one counted. `excludedEmployer` is the current employer being the
 * client or a company the Role excludes, which no persona may find.
 */
export const autonomousSourcingPersonaSearchCodeCheckReasons = Object.freeze([
  "employer",
  "excludedEmployer",
  "title",
  "location",
  "experience",
  "tenure",
  "pastEmployer",
  "education",
] as const);
export type AutonomousSourcingPersonaSearchCodeCheckReason =
  (typeof autonomousSourcingPersonaSearchCodeCheckReasons)[number];

/**
 * What a persona search's returned people came to: the rows Exa sent that could not be read
 * (`quarantined`), the first failing code check of each profile, and what the persist door then
 * dropped. Counts only, never an identity: a person on a do-not-contact list is a number here.
 */
export const autonomousSourcingPersonaSearchDropCountKeys = Object.freeze([
  "quarantined",
  ...autonomousSourcingPersonaSearchCodeCheckReasons,
  "suppressed",
  "pipeline",
  "duplicate",
  "identityConflict",
  "redactedProfile",
] as const);
export type AutonomousSourcingPersonaSearchDropCountKey =
  (typeof autonomousSourcingPersonaSearchDropCountKeys)[number];

/** The counts the step knows before storage: unreadable rows and the code check's reasons. */
export const autonomousSourcingPersonaSearchFilterCountKeys = Object.freeze([
  "quarantined",
  ...autonomousSourcingPersonaSearchCodeCheckReasons,
] as const);
export type AutonomousSourcingPersonaSearchFilterCountKey =
  (typeof autonomousSourcingPersonaSearchFilterCountKeys)[number];

export const autonomousSourcingPersonaSearchClaimOutcomes = Object.freeze([
  "claimed",
  "done",
  "waiting",
  "not_enabled",
  "role_inactive",
  "cycle_cap_reached",
  "monthly_cap_reached",
  "stale",
  "not_planned",
  "not_role_personas",
  "not_found",
  "invalid_request",
] as const);
export type AutonomousSourcingPersonaSearchClaimOutcome =
  (typeof autonomousSourcingPersonaSearchClaimOutcomes)[number];

export const autonomousSourcingPersonaSearchDispatchOutcomes = Object.freeze([
  "dispatched",
  "already_dispatched",
  "already_settled",
  "persona_retired",
  "company_skipped",
  "waiting",
  "not_enabled",
  "role_inactive",
  "cycle_cap_reached",
  "monthly_cap_reached",
  "stale",
  "not_found",
  "invalid_request",
] as const);
export type AutonomousSourcingPersonaSearchDispatchOutcome =
  (typeof autonomousSourcingPersonaSearchDispatchOutcomes)[number];

export const autonomousSourcingPersonaSearchPersistOutcomes = Object.freeze([
  "persisted",
  "replayed",
  "already_settled",
  "stale",
  "lease_expired",
  "connection_unavailable",
  "invalid_request",
  "not_found",
] as const);
export type AutonomousSourcingPersonaSearchPersistOutcome =
  (typeof autonomousSourcingPersonaSearchPersistOutcomes)[number];

export const autonomousSourcingPersonaSearchSettleOutcomes = Object.freeze([
  "settled",
  "late_cost_recorded",
  "unchanged",
  "invalid_request",
  "not_found",
] as const);
export type AutonomousSourcingPersonaSearchSettleOutcome =
  (typeof autonomousSourcingPersonaSearchSettleOutcomes)[number];
