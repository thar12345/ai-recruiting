/**
 * The vocabulary of the one-time Crustdata headcount backfill of a market company.
 *
 * An operator confirms one bulk request for the companies tracked so far, and a daily
 * automatic request covers the companies tracked after it. Each company is identified
 * once, free, and paid for at most once, ever: the fetch row is written before the paid
 * call and a fetch left behind is never sent again. The numbers (the credits a company
 * holds against the day's cap, the credit price, the backfill share of the day's cap)
 * live in the autonomous sourcing policy row and are never held here.
 *
 * Every tuple below is also a set of literals in
 * `supabase/migrations/*_market_headcount_backfill.sql`.
 * `scripts/database/market-headcount-backfill-catalogue.test.ts` fails when a literal
 * differs from the values here.
 */

/** A bulk request is confirmed by an operator, an automatic one is queued by the daily cron. */
export const marketHeadcountBackfillRequestKinds = Object.freeze([
  "bulk",
  "automatic",
] as const);
export type MarketHeadcountBackfillRequestKind =
  (typeof marketHeadcountBackfillRequestKinds)[number];

/**
 * Queued, running and waiting for the cap are the active states, and at most one
 * request is active at a time. A request that reached its ceiling does not continue.
 */
export const marketHeadcountBackfillRequestStatuses = Object.freeze([
  "queued",
  "running",
  "waiting_for_cap",
  "completed",
  "ceiling_reached",
  "failed",
] as const);
export type MarketHeadcountBackfillRequestStatus =
  (typeof marketHeadcountBackfillRequestStatuses)[number];

/** Why a request is not simply running or completed. */
export const marketHeadcountBackfillStopReasons = Object.freeze([
  "ceiling_reached",
  "cap_reached",
  "daily_limit_reached",
  "provider_not_configured",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_not_entitled",
  "provider_endpoint_unavailable",
  "workflow_retries_exhausted",
] as const);
export type MarketHeadcountBackfillStopReason =
  (typeof marketHeadcountBackfillStopReasons)[number];

/** Where one paid fetch stands. Only `not_sent` and `refused` leave the company fetchable. */
export const marketHeadcountFetchStatuses = Object.freeze([
  "dispatching",
  "completed",
  "refused",
  "failed",
  "ambiguous",
  "interrupted",
  "not_sent",
] as const);
export type MarketHeadcountFetchStatus =
  (typeof marketHeadcountFetchStatuses)[number];

/** How the caller reports a fetch it dispatched. */
export const marketHeadcountFetchResults = Object.freeze([
  "completed",
  "refused",
  "failed",
  "ambiguous",
  "not_sent",
] as const);
export type MarketHeadcountFetchResult =
  (typeof marketHeadcountFetchResults)[number];

/** A closed code for a provider answer. No provider text is ever stored. */
export const marketHeadcountProviderErrorCodes = Object.freeze([
  "provider_not_configured",
  "provider_invalid_request",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_not_entitled",
  "provider_rate_limited",
  "provider_unavailable",
  "provider_timeout",
  "provider_response_malformed",
  "provider_response_oversized",
  "provider_endpoint_unavailable",
] as const);
export type MarketHeadcountProviderErrorCode =
  (typeof marketHeadcountProviderErrorCodes)[number];

/** What a fetch row may record as its error: a provider code, or a crash that left it dispatching. */
export const marketHeadcountFetchErrorCodes = Object.freeze([
  ...marketHeadcountProviderErrorCodes,
  "fetch_interrupted",
] as const);
export type MarketHeadcountFetchErrorCode =
  (typeof marketHeadcountFetchErrorCodes)[number];

/** Why a company's identification found nothing to pay for. */
export const marketCompanyIdentityReasonCodes = Object.freeze([
  "no_confident_match",
  "ambiguous_match",
  "name_refused",
  "crust_company_duplicate",
] as const);
export type MarketCompanyIdentityReasonCode =
  (typeof marketCompanyIdentityReasonCodes)[number];

/**
 * Why a company's backfill is not pending or completed: it was not found (an identity
 * reason), it is uncertain (a crash or an unreadable answer after a paid call may have
 * been sent) or it failed with a provider code.
 */
export const marketCompanyBackfillReasonCodes = Object.freeze([
  ...marketCompanyIdentityReasonCodes,
  "fetch_interrupted",
  "fetch_ambiguous",
  ...marketHeadcountProviderErrorCodes,
] as const);
export type MarketCompanyBackfillReasonCode =
  (typeof marketCompanyBackfillReasonCodes)[number];

/** The Crustdata calls a worker asks to be admitted: one free, one paid. */
export const marketHeadcountEndpoints = Object.freeze([
  "identify",
  "company_enrich",
] as const);
export type MarketHeadcountEndpoint = (typeof marketHeadcountEndpoints)[number];

/**
 * Who a headcount point came from: Crustdata's backfill, or Exa's daily snapshot. A
 * Crustdata point names the fetch it came from and an Exa point its snapshot.
 */
export const marketHeadcountProviders = Object.freeze([
  "crust",
  "exa",
] as const);
export type MarketHeadcountProvider = (typeof marketHeadcountProviders)[number];

/** How the caller reports the identification of a company. */
export const marketCompanyIdentityResults = Object.freeze([
  "resolved",
  "unresolved",
  "failed",
] as const);
export type MarketCompanyIdentityResult =
  (typeof marketCompanyIdentityResults)[number];

/** What the operator door answers, to inspect and to confirm. */
export const marketHeadcountPrepareOutcomes = Object.freeze([
  "inspected",
  "created",
  "replayed",
  "actor_forbidden",
  "invalid_request",
  "count_mismatch",
  "nothing_to_backfill",
  "active_request_exists",
  "idempotency_conflict",
] as const);
export type MarketHeadcountPrepareOutcome =
  (typeof marketHeadcountPrepareOutcomes)[number];

/** What claiming the job of a request answers. */
export const marketHeadcountClaimOutcomes = Object.freeze([
  "claimed",
  "busy",
  "stale",
  "not_found",
] as const);
export type MarketHeadcountClaimOutcome =
  (typeof marketHeadcountClaimOutcomes)[number];

/**
 * What admitting a call answers. `waiting` is the account's Crustdata pacing,
 * `cap_reached` and `daily_limit_reached` write nothing and end the day's work, and
 * `already_dispatched` means the company was paid for or is being paid for.
 */
export const marketHeadcountAdmitOutcomes = Object.freeze([
  "admitted",
  "waiting",
  "already_identified",
  "cap_reached",
  "daily_limit_reached",
  "ceiling_reached",
  "already_dispatched",
  "not_eligible",
  "stale",
  "not_found",
  "invalid_request",
] as const);
export type MarketHeadcountAdmitOutcome =
  (typeof marketHeadcountAdmitOutcomes)[number];

/** What recording a company's identification answers. */
export const marketHeadcountIdentityOutcomes = Object.freeze([
  "resolved",
  "unresolved",
  "duplicate",
  "left_pending",
  "unchanged",
  "stale",
  "not_found",
  "invalid_request",
] as const);
export type MarketHeadcountIdentityOutcome =
  (typeof marketHeadcountIdentityOutcomes)[number];

/** What settling a fetch answers: how it ended, or why nothing changed. */
export const marketHeadcountSettleOutcomes = Object.freeze([
  ...marketHeadcountFetchResults,
  "unchanged",
  "stale",
  "not_found",
  "invalid_request",
] as const);
export type MarketHeadcountSettleOutcome =
  (typeof marketHeadcountSettleOutcomes)[number];

/** What handing the job back answers. */
export const marketHeadcountReleaseOutcomes = Object.freeze([
  "released",
  "stale",
] as const);
export type MarketHeadcountReleaseOutcome =
  (typeof marketHeadcountReleaseOutcomes)[number];

/** What ending a request answers: the status it took, or why nothing changed. */
export const marketHeadcountCompleteOutcomes = Object.freeze([
  "completed",
  "ceiling_reached",
  "waiting_for_cap",
  "failed",
  "replayed",
  "stale",
  "not_found",
  "invalid_request",
] as const);
export type MarketHeadcountCompleteOutcome =
  (typeof marketHeadcountCompleteOutcomes)[number];

/** What the retries-exhausted door answers. */
export const marketHeadcountDeadLetterOutcomes = Object.freeze([
  "dead_lettered",
  "replayed",
  "busy",
  "not_found",
] as const);
export type MarketHeadcountDeadLetterOutcome =
  (typeof marketHeadcountDeadLetterOutcomes)[number];

/** What the daily cron's door answers. */
export const marketHeadcountQueueOutcomes = Object.freeze([
  "queued",
  "nothing_to_queue",
] as const);
export type MarketHeadcountQueueOutcome =
  (typeof marketHeadcountQueueOutcomes)[number];
