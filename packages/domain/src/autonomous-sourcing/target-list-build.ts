/**
 * The vocabulary of one build of a Role's target list: the agent proposes
 * companies, Exa confirms the recommended ones, and the confirmed ones join the
 * list beside the companies the Role Brain names.
 *
 * Every tuple is also written as a literal in SQL, in the CHECKs of the builds
 * and proposals tables, because the build runs in the database.
 * `scripts/database/autonomous-sourcing-target-list-build-catalogue.test.ts`
 * fails when a literal differs from its tuple.
 */

/** Who or what asked for the build. */
export const autonomousSourcingTargetListBuildTriggerKinds = [
  "switch_on",
  "member_refresh",
  "inputs_changed",
] as const;
export type AutonomousSourcingTargetListBuildTriggerKind =
  (typeof autonomousSourcingTargetListBuildTriggerKinds)[number];

export const autonomousSourcingTargetListBuildStatuses = [
  "queued",
  "researching",
  "confirming",
  "completed",
  "failed",
] as const;
export type AutonomousSourcingTargetListBuildStatus =
  (typeof autonomousSourcingTargetListBuildStatuses)[number];

/** The statuses in which a Role has a build in flight. */
export const autonomousSourcingTargetListBuildActiveStatuses = [
  "queued",
  "researching",
  "confirming",
] as const satisfies readonly AutonomousSourcingTargetListBuildStatus[];

/**
 * Why a build failed. A build whose confirmations stopped early still completes:
 * the names it did not reach are `not_checked`, not a failed build.
 */
export const autonomousSourcingTargetListBuildErrorCodes = [
  "not_enabled",
  "role_inactive",
  "prompt_unavailable",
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
  "search_missing",
  "output_invalid",
  "protected_attribute",
  "research_interrupted",
  "workflow_retries_exhausted",
] as const;
export type AutonomousSourcingTargetListBuildErrorCode =
  (typeof autonomousSourcingTargetListBuildErrorCodes)[number];

/** What a proposal is for. Only `recommended` becomes a target. */
export const autonomousSourcingTargetProposalKinds = [
  "recommended",
  "client_affiliate",
  "anti_pattern_exclusion",
] as const;
export type AutonomousSourcingTargetProposalKind =
  (typeof autonomousSourcingTargetProposalKinds)[number];

/**
 * Where a recommended proposal stands. `pending` until Exa answers; a proposal no
 * Exa company matches is `not_confirmed` and never becomes a target, an unknown
 * or interrupted answer is `uncertain`, and one the build ended before is
 * `not_checked`.
 */
export const autonomousSourcingTargetProposalConfirmationStatuses = [
  "pending",
  "confirmed",
  "not_confirmed",
  "uncertain",
  "not_checked",
] as const;
export type AutonomousSourcingTargetProposalConfirmationStatus =
  (typeof autonomousSourcingTargetProposalConfirmationStatuses)[number];

/** What the merge did with a confirmed proposal that joined the list. */
export const autonomousSourcingTargetProposalMergeOutcomes = [
  "added",
  "merged",
] as const;
export type AutonomousSourcingTargetProposalMergeOutcome =
  (typeof autonomousSourcingTargetProposalMergeOutcomes)[number];

/** Why a proposal did not become a target or an exclusion. */
export const autonomousSourcingTargetProposalDropCodes = [
  "no_match",
  "lookup_ambiguous",
  "lookup_failed",
  "lookup_interrupted",
  "not_checked",
  "query_refused",
  "company_excluded",
  "target_removed",
  "duplicate_in_build",
  "already_excluded",
  "exclusion_lifted",
  "listed_by_member",
  "unknown_anti_pattern",
  "name_invalid",
] as const;
export type AutonomousSourcingTargetProposalDropCode =
  (typeof autonomousSourcingTargetProposalDropCodes)[number];

/**
 * What happened when a finished build tried to open the Role's first cycle:
 * `opened`, or the reason the cycle gate refused. The gate's reasons are the
 * ones the Start button reports.
 */
export const autonomousSourcingTargetListBuildCycleStartOutcomes = [
  "opened",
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
] as const;
export type AutonomousSourcingTargetListBuildCycleStartOutcome =
  (typeof autonomousSourcingTargetListBuildCycleStartOutcomes)[number];
