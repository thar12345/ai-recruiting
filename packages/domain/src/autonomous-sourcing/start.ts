import { autonomousSourcingPersonaCycleOpenOutcomes } from "./persona-cycle.ts";

/**
 * The automatic start of a Role in the role_personas persona mode, and a Member's start of one. Each
 * tuple is also a literal list in the table or a door in SQL, and
 * `scripts/database/autonomous-sourcing-start-catalogue.test.ts` fails when a literal differs from
 * its value.
 */

/** Who started the Role: the sweep for a new Role, or a Member from /v2. */
export const autonomousSourcingStartKinds = Object.freeze([
  "automatic",
  "member",
] as const);
export type AutonomousSourcingStartKind =
  (typeof autonomousSourcingStartKinds)[number];

/**
 * `pending` until the Role's first round is open (`opened`), another round was already open
 * (`superseded`) or the start no longer applies (`cancelled`).
 */
export const autonomousSourcingStartStatuses = Object.freeze([
  "pending",
  "opened",
  "superseded",
  "cancelled",
] as const);
export type AutonomousSourcingStartStatus =
  (typeof autonomousSourcingStartStatuses)[number];

/** Why a start was superseded or cancelled; `restarted` is a newer start of the same Role. */
export const autonomousSourcingStartEndReasons = Object.freeze([
  "cycle_active",
  "not_enabled",
  "not_role_personas",
  "role_not_found",
  "restarted",
] as const);
export type AutonomousSourcingStartEndReason =
  (typeof autonomousSourcingStartEndReasons)[number];

/**
 * Every reason a Role is not running, in the order the application shows them. SQL produces all but
 * `role_title_screened`, whose rule is the title screen of the brief and is added by the
 * application.
 */
export const autonomousSourcingStartWaits = Object.freeze([
  "role_inactive",
  "role_brain_not_approved",
  "company_brain_missing",
  "seniority_band_missing",
  "client_stage_unknown",
  "role_title_screened",
  "before_go_live",
  "no_target_companies",
  "monthly_cap_reached",
  "sourcing_search_active",
] as const);
export type AutonomousSourcingStartWait =
  (typeof autonomousSourcingStartWaits)[number];

/** What the door that starts one Role for the sweep answers. */
export const autonomousSourcingEnrolOutcomes = Object.freeze([
  "started",
  "busy",
  "invalid_request",
  "role_not_found",
  "has_settings",
  "automatic_start_off",
  "before_go_live",
  "role_inactive",
  "role_brain_not_approved",
  "company_brain_missing",
  "seniority_band_missing",
  "client_stage_unknown",
  "monthly_cap_reached",
] as const);
export type AutonomousSourcingEnrolOutcome =
  (typeof autonomousSourcingEnrolOutcomes)[number];

/**
 * What the door of a Member's start answers. The application adds `feature_disabled`, its own
 * refusal while the feature gate is off, given before the database is reached.
 */
export const autonomousSourcingMemberStartOutcomes = Object.freeze([
  "started",
  "unchanged",
  "replayed",
  "actor_forbidden",
  "invalid_request",
  "role_not_found",
  "not_role_personas",
  "state_conflict",
  "idempotency_conflict",
  "role_inactive",
  "role_brain_not_approved",
  "company_brain_missing",
  "seniority_band_missing",
  "monthly_cap_reached",
] as const);
export type AutonomousSourcingMemberStartOutcome =
  (typeof autonomousSourcingMemberStartOutcomes)[number];

/**
 * What an attempt to open a start's first round can have answered, as the door records it: every
 * answer of the door that opens a round, and `not_ready` for a brief that lacks a part.
 */
export const autonomousSourcingStartAttemptOutcomes = Object.freeze([
  ...autonomousSourcingPersonaCycleOpenOutcomes,
  "not_ready",
] as const);
export type AutonomousSourcingStartAttemptOutcome =
  (typeof autonomousSourcingStartAttemptOutcomes)[number];

export const autonomousSourcingStartRecordOutcomes = Object.freeze([
  "recorded",
  "already_settled",
  "not_found",
  "invalid_request",
] as const);
export type AutonomousSourcingStartRecordOutcome =
  (typeof autonomousSourcingStartRecordOutcomes)[number];

export const autonomousSourcingStartStateOutcomes = Object.freeze([
  "loaded",
  "actor_forbidden",
  "invalid_request",
] as const);
export type AutonomousSourcingStartStateOutcome =
  (typeof autonomousSourcingStartStateOutcomes)[number];
