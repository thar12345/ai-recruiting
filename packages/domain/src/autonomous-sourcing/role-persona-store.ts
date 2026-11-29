/**
 * The vocabulary of the Role persona store: personas of a Role, their immutable versions, the
 * companies each version names, and the runs that write them. A persona is never edited, a new
 * version replaces it, and a run is one attempt of the persona writer for one Role.
 *
 * Every tuple here is also a literal in SQL, in the CHECKs of the store's tables and the closed
 * outcomes of its doors. `scripts/database/autonomous-sourcing-role-persona-catalogue.test.ts`
 * fails when a literal differs from its value. The shape and limits of a version's spec live in
 * `role-persona.ts`.
 */

export const autonomousSourcingRolePersonaStatuses = [
  "active",
  "retired",
] as const;
export type AutonomousSourcingRolePersonaStatus =
  (typeof autonomousSourcingRolePersonaStatuses)[number];

/**
 * Why a persona was retired. Only `writer_dropped` is written by the store's own doors; the other
 * two are defined here so the Member door and the upkeep door never widen the CHECK.
 */
export const autonomousSourcingRolePersonaRetireReasons = [
  "writer_dropped",
  "member_retired",
  "low_approval",
] as const;
export type AutonomousSourcingRolePersonaRetireReason =
  (typeof autonomousSourcingRolePersonaRetireReasons)[number];

/** Who wrote a version: the persona writer, or a Member who edited a persona. */
export const autonomousSourcingRolePersonaVersionOrigins = [
  "agent",
  "human_edit",
] as const;
export type AutonomousSourcingRolePersonaVersionOrigin =
  (typeof autonomousSourcingRolePersonaVersionOrigins)[number];

/** A version's companies: where the persona's people work now, and where they used to work. */
export const autonomousSourcingRolePersonaCompanyKinds = [
  "source",
  "past",
] as const;
export type AutonomousSourcingRolePersonaCompanyKind =
  (typeof autonomousSourcingRolePersonaCompanyKinds)[number];

/** What made a persona-writing run necessary. */
export const autonomousSourcingPersonaRunTriggers = [
  "first",
  "brief_changed",
  "feedback",
  "lessons",
  "member_request",
] as const;
export type AutonomousSourcingPersonaRunTrigger =
  (typeof autonomousSourcingPersonaRunTriggers)[number];

export const autonomousSourcingPersonaRunStatuses = [
  "writing",
  "completed",
  "failed",
] as const;
export type AutonomousSourcingPersonaRunStatus =
  (typeof autonomousSourcingPersonaRunStatuses)[number];

/**
 * Why a run failed. The provider and attempt codes are the learning run's, because both agents
 * call the same provider through the same classifier, and `cycle_cap_reached` is the persona
 * writer's own cap. `cycle_ended` (the round finished before the call) and `completion_refused`
 * (the store refused the answer at completion) are written only by the writer's own finish helper,
 * never through the store's fail door. Defined once, so the writer's attempt doors and the
 * dead-letter path never widen the CHECK.
 */
export const autonomousSourcingPersonaRunFailureReasons = [
  "not_enabled",
  "role_inactive",
  "prompt_unavailable",
  "cycle_cap_reached",
  "monthly_cap_reached",
  "configuration_unavailable",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_permission_denied",
  "provider_rate_limited",
  "provider_refused",
  "provider_timeout",
  "provider_unavailable",
  "provider_unknown_failure",
  "provider_incomplete",
  "output_invalid",
  "attempt_interrupted",
  "workflow_retries_exhausted",
  "cycle_ended",
  "completion_refused",
] as const;
export type AutonomousSourcingPersonaRunFailureReason =
  (typeof autonomousSourcingPersonaRunFailureReasons)[number];

/** The numbers a persona carries, as the web read names them. */
export const autonomousSourcingRolePersonaCounters = [
  "found",
  "codePassed",
  "strong",
  "maybe",
  "no",
  "approved",
  "rejected",
] as const;
export type AutonomousSourcingRolePersonaCounter =
  (typeof autonomousSourcingRolePersonaCounters)[number];

export const autonomousSourcingPersonaRunBeginOutcomes = [
  "opened",
  "replayed",
  "ended",
  "run_open",
  "idempotency_conflict",
  "invalid_request",
  "role_not_found",
  "role_inactive",
  "not_role_personas",
] as const;
export type AutonomousSourcingPersonaRunBeginOutcome =
  (typeof autonomousSourcingPersonaRunBeginOutcomes)[number];

export const autonomousSourcingPersonaRunCompleteOutcomes = [
  "completed",
  "replayed",
  "stale",
  "not_found",
  "invalid_request",
  "ai_run_invalid",
  "persona_not_found",
  "member_held",
  "company_not_offered",
  "spec_invalid",
  "persona_count",
  "label_duplicate",
] as const;
export type AutonomousSourcingPersonaRunCompleteOutcome =
  (typeof autonomousSourcingPersonaRunCompleteOutcomes)[number];

export const autonomousSourcingPersonaRunFailOutcomes = [
  "failed",
  "replayed",
  "stale",
  "not_found",
  "invalid_request",
] as const;
export type AutonomousSourcingPersonaRunFailOutcome =
  (typeof autonomousSourcingPersonaRunFailOutcomes)[number];

export const autonomousSourcingRolePersonaLoadOutcomes = [
  "loaded",
  "actor_forbidden",
  "role_not_found",
] as const;
export type AutonomousSourcingRolePersonaLoadOutcome =
  (typeof autonomousSourcingRolePersonaLoadOutcomes)[number];
