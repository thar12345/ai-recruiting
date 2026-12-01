/**
 * The vocabulary of a Member's changes to a Role's personas: edit, add, retire, restore and hand
 * back. A Member never edits a version in place; an edit or an add writes a new version marked as
 * theirs and the persona is held by that Member, so the persona writer leaves it alone until the
 * Member hands it back.
 *
 * Every tuple here is also a literal in SQL, in the closed outcomes of the doors and in the CHECK
 * of the action table. `scripts/database/autonomous-sourcing-role-persona-edit-catalogue.test.ts`
 * fails when a literal differs from its value.
 */

import type {
  AutonomousSourcingRolePersonaRefusalReason,
  AutonomousSourcingRolePersonaSpec,
} from "./role-persona.ts";

/** What a Member did to a persona; one immutable action row each. */
export const autonomousSourcingRolePersonaMemberActions = [
  "edited",
  "added",
  "retired",
  "restored",
  "released",
] as const;
export type AutonomousSourcingRolePersonaMemberAction =
  (typeof autonomousSourcingRolePersonaMemberActions)[number];

export const autonomousSourcingRolePersonaEditOutcomes = [
  "edited",
  "replayed",
  "unchanged",
  "stale",
  "actor_forbidden",
  "invalid_request",
  "role_not_found",
  "not_role_personas",
  "persona_not_found",
  "persona_retired",
  "spec_invalid",
  "company_not_offered",
  "label_duplicate",
  "idempotency_conflict",
] as const;
export type AutonomousSourcingRolePersonaEditOutcome =
  (typeof autonomousSourcingRolePersonaEditOutcomes)[number];

export const autonomousSourcingRolePersonaAddOutcomes = [
  "added",
  "replayed",
  "actor_forbidden",
  "invalid_request",
  "role_not_found",
  "not_role_personas",
  "spec_invalid",
  "company_not_offered",
  "persona_count",
  "label_duplicate",
  "idempotency_conflict",
] as const;
export type AutonomousSourcingRolePersonaAddOutcome =
  (typeof autonomousSourcingRolePersonaAddOutcomes)[number];

/** Retire, restore and release share one set of outcomes; the door says which one applies. */
export const autonomousSourcingRolePersonaChangeOutcomes = [
  "retired",
  "restored",
  "released",
  "replayed",
  "unchanged",
  "stale",
  "actor_forbidden",
  "invalid_request",
  "role_not_found",
  "not_role_personas",
  "persona_not_found",
  "last_persona",
  "persona_count",
  "label_duplicate",
  "idempotency_conflict",
] as const;
export type AutonomousSourcingRolePersonaChangeOutcome =
  (typeof autonomousSourcingRolePersonaChangeOutcomes)[number];

export const autonomousSourcingRolePersonaEditContextOutcomes = [
  "loaded",
  "actor_forbidden",
  "role_not_found",
  "not_role_personas",
] as const;
export type AutonomousSourcingRolePersonaEditContextOutcome =
  (typeof autonomousSourcingRolePersonaEditContextOutcomes)[number];

/** The longest note a Member gives when retiring a persona. */
export const autonomousSourcingRolePersonaRetireNoteLength = 300;

/**
 * Reasons only the Member commands give, beside the persona rules of
 * `autonomousSourcingRolePersonaRefusalReasons`: the submitted titles or years would be changed by
 * the Role's seniority band (a Member is told, not silently clamped), the Role has no approved
 * band yet, or the retire note is not one line of text.
 */
export const autonomousSourcingRolePersonaEditRefusalReasons = [
  "outside_seniority_band",
  "brief_not_ready",
  "note_invalid",
] as const;
export type AutonomousSourcingRolePersonaEditRefusalReason =
  (typeof autonomousSourcingRolePersonaEditRefusalReasons)[number];

export type AutonomousSourcingRolePersonaEditRefusal = Readonly<{
  outcome: "refused";
  reason:
    | AutonomousSourcingRolePersonaRefusalReason
    | AutonomousSourcingRolePersonaEditRefusalReason;
  path: string;
}>;

/**
 * Where the seniority band would change what a Member submitted, or null. `accepted` is the same
 * persona after the band clamp: the first submitted title it dropped is named by index, else a
 * changed range of years is named as a whole. A null maximum counts as a change, because the clamp
 * always closes the range.
 */
export function findAutonomousSourcingRolePersonaBandAdjustment(
  submitted: AutonomousSourcingRolePersonaSpec,
  accepted: AutonomousSourcingRolePersonaSpec,
): Readonly<{ path: string }> | null {
  const kept = new Set(accepted.titles);
  const dropped = submitted.titles.findIndex((title) => !kept.has(title));
  if (dropped >= 0) return { path: `spec.titles[${String(dropped)}]` };
  if (
    submitted.experienceYears.min !== accepted.experienceYears.min ||
    submitted.experienceYears.max !== accepted.experienceYears.max
  ) {
    return { path: "spec.experienceYears" };
  }
  return null;
}
