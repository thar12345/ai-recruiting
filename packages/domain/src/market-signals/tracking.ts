/**
 * The vocabulary of the market company table and the daily refresh spend ledger.
 *
 * A market company is one company, identified by its Exa company id, that a switched-on
 * Role lists or a later signal names. The ledger caps what the market refresh may spend
 * in one UTC day. The numbers (the cap, the reserve prices, the credit price, how many
 * companies are shown, how many quiet days make a company dormant) live in the
 * autonomous sourcing policy row and are never held here.
 *
 * Every tuple below is also a set of literals in
 * `supabase/migrations/*_market_company_tracking.sql`, except the entry reasons, whose
 * widened check and `private.track_market_company` live in the newest
 * `*_talent_intelligence_company_tracking.sql`.
 * `scripts/database/market-signals-tracking-catalogue.test.ts` fails when a literal
 * differs from the values here.
 */

/**
 * Why a company entered the table. `role_target` is written by the target list doors and
 * `news_event` by the news record door. `member` is a company a Member asked to track and
 * `peer` one a job asked for, both written by the talent intelligence request doors.
 */
export const marketCompanyEntryReasons = Object.freeze([
  "role_target",
  "peer",
  "news_event",
  "member",
] as const);
export type MarketCompanyEntryReason =
  (typeof marketCompanyEntryReasons)[number];

/** A dormant company is refreshed no more until a Role or a live signal brings it back. */
export const marketCompanyTrackingStatuses = Object.freeze([
  "tracked",
  "dormant",
] as const);
export type MarketCompanyTrackingStatus =
  (typeof marketCompanyTrackingStatuses)[number];

/**
 * Where the one-time Crustdata backfill of a company stands. `uncertain` is a company
 * whose paid call may have been sent and whose answer is unknown, and it is never paid
 * for again.
 */
export const marketCompanyBackfillStatuses = Object.freeze([
  "pending",
  "completed",
  "not_found",
  "failed",
  "uncertain",
] as const);
export type MarketCompanyBackfillStatus =
  (typeof marketCompanyBackfillStatuses)[number];

/** What tracking one company answers. It never raises. */
export const marketCompanyTrackOutcomes = Object.freeze([
  "tracked",
  "revived",
  "already_tracked",
  "invalid_request",
] as const);
export type MarketCompanyTrackOutcome =
  (typeof marketCompanyTrackOutcomes)[number];

/** What the daily dormancy pass answers. A day is settled once. */
export const marketCompanyTrackingPassOutcomes = Object.freeze([
  "settled",
  "already_settled",
] as const);
export type MarketCompanyTrackingPassOutcome =
  (typeof marketCompanyTrackingPassOutcomes)[number];

/** What a paid market call is for. */
export const marketRefreshSpendPurposes = Object.freeze([
  "exa_company_lookup",
  "crustdata_backfill",
  "news_research",
] as const);
export type MarketRefreshSpendPurpose =
  (typeof marketRefreshSpendPurposes)[number];

/** What asking for room under the daily cap answers. `cap_reached` writes nothing. */
export const marketRefreshReserveOutcomes = Object.freeze([
  "admitted",
  "cap_reached",
  "invalid_request",
] as const);
export type MarketRefreshReserveOutcome =
  (typeof marketRefreshReserveOutcomes)[number];

/** A reservation holds its worst-case price until it settles or is released unsent. */
export const marketRefreshReservationStatuses = Object.freeze([
  "reserved",
  "settled",
  "not_sent",
] as const);
export type MarketRefreshReservationStatus =
  (typeof marketRefreshReservationStatuses)[number];

/** What settling a reservation answers. */
export const marketRefreshSettleOutcomes = Object.freeze([
  "settled",
  "not_sent",
  "unchanged",
  "not_found",
  "invalid_request",
] as const);
export type MarketRefreshSettleOutcome =
  (typeof marketRefreshSettleOutcomes)[number];
