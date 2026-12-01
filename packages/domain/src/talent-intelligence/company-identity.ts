/**
 * How one tracked company is known across providers. A market company carries identifiers: the Exa
 * company id it is keyed by, a Crustdata company id and the domains its records name. Each identifier
 * belongs to one company, and two records are the same company only on an exact identifier or an exact
 * domain. A name never links, because two companies share a name far more often than a domain.
 *
 * `private.attach_market_company_identifier` applies the same rules in the database. The closed lists
 * below are also literals in the migration, and
 * `scripts/database/talent-intelligence-company-tracking-catalogue.test.ts` fails when they differ.
 */
import {
  isEmployerIdentityDomain,
  normalizeCompanyWebsiteDomain,
} from "../company-website-domain.ts";

export const marketCompanyIdentifierKinds = [
  "exa_id",
  "crust_id",
  "domain",
] as const;
export type MarketCompanyIdentifierKind =
  (typeof marketCompanyIdentifierKinds)[number];

/** Who wrote an identifier row. */
export const marketCompanyIdentifierSources = [
  "backfill",
  "market_row",
  "request",
  "repair",
  "member",
] as const;
export type MarketCompanyIdentifierSource =
  (typeof marketCompanyIdentifierSources)[number];

/**
 * What attaching an identifier to a company answers. It never raises: an identifier another company
 * holds is a conflict and nothing moves, and one whose lock another transaction holds is skipped, to
 * be attached by the daily repair.
 */
export const marketCompanyIdentifierAttachOutcomes = [
  "attached",
  "already_attached",
  "conflict",
  "skipped_busy",
  "skipped_invalid",
] as const;
export type MarketCompanyIdentifierAttachOutcome =
  (typeof marketCompanyIdentifierAttachOutcomes)[number];

export const marketCompanyIdentifierConflictStatuses = [
  "open",
  "resolved",
] as const;
export type MarketCompanyIdentifierConflictStatus =
  (typeof marketCompanyIdentifierConflictStatuses)[number];

/** A Member keeps the holder, or moves the identifier to the claimant. An Exa id never moves. */
export const marketCompanyIdentifierConflictResolutions = [
  "kept_holder",
  "moved_to_claimant",
] as const;
export type MarketCompanyIdentifierConflictResolution =
  (typeof marketCompanyIdentifierConflictResolutions)[number];

/** Where a conflict was first seen. */
export const marketCompanyIdentifierConflictSources = [
  "backfill",
  "market_row",
  "request",
  "repair",
] as const;
export type MarketCompanyIdentifierConflictSource =
  (typeof marketCompanyIdentifierConflictSources)[number];

/**
 * The exact normalised host of a website or domain, or null when it names no employer. It is the
 * rule of `private.autonomous_sourcing_company_domain_key` followed by
 * `private.is_employer_identity_domain`. It never reduces a host to its registrable domain, so
 * `eu.acme.com` stays distinct from `acme.com`.
 */
export function normalizeMarketCompanyDomain(value: unknown): string | null {
  const domain = normalizeCompanyWebsiteDomain(value);
  return domain !== null && isEmployerIdentityDomain(domain) ? domain : null;
}

const crustCompanyIdPattern = /^[1-9][0-9]{0,18}$/u;

/** A Crustdata company id as the backfill's fetch table stores it: digits, no leading zero. */
export function isCrustCompanyId(value: unknown): value is string {
  return typeof value === "string" && crustCompanyIdPattern.test(value);
}

export type MarketCompanyIdentifierMatch = Readonly<{
  kind: MarketCompanyIdentifierKind;
  marketCompanyId: string;
}>;

export type MarketCompanyLinkDecision =
  | Readonly<{ outcome: "none" }>
  | Readonly<{ outcome: "linked"; marketCompanyId: string }>
  | Readonly<{ outcome: "conflict"; marketCompanyIds: readonly string[] }>;

/**
 * What the identifiers a request matched say about it. No match is none. One company, however many of
 * the request's identifiers named it, is that company. Two or more companies are a conflict and
 * nothing links. The input has no name field, so a name can never link.
 */
export function decideMarketCompanyLink(
  matches: readonly MarketCompanyIdentifierMatch[],
): MarketCompanyLinkDecision {
  const companyIds = [
    ...new Set(matches.map((match) => match.marketCompanyId)),
  ];
  if (companyIds.length === 0) return Object.freeze({ outcome: "none" });
  if (companyIds.length === 1) {
    return Object.freeze({
      outcome: "linked",
      marketCompanyId: companyIds[0]!,
    });
  }
  return Object.freeze({
    outcome: "conflict",
    marketCompanyIds: Object.freeze(companyIds),
  });
}

/**
 * Whether a peer's Crustdata id may be attached to the company Exa confirmed for it: only when the
 * request's own domain and the company's domain are the same host. A name match alone never attaches
 * it.
 */
export function requestCrustIdLinks(
  domains: Readonly<{
    requestDomain: string | null;
    companyDomain: string | null;
  }>,
): boolean {
  const requestDomain = normalizeMarketCompanyDomain(domains.requestDomain);
  const companyDomain = normalizeMarketCompanyDomain(domains.companyDomain);
  return (
    requestDomain !== null &&
    companyDomain !== null &&
    requestDomain === companyDomain
  );
}
