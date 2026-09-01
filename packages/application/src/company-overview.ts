/**
 * The Company page's read surface.
 *
 * The register answers a question the schema could not: which Role currently
 * sends from which inbox. It is derived from the campaign version that binds an
 * inbox, so an inbox no version names reads as a spare - which is the state
 * that keeps the warm-up off the critical path for the next Role.
 */

export type CompanyOverviewSnapshot = Readonly<{
  companyId: string;
  name: string;
  primaryDomain: string | null;
  slug: string;
  status: string;
}>;

export type CompanySendingInboxSnapshot = Readonly<{
  dailyCap: number | null;
  dailyCapCeiling: number | null;
  email: string;
  holdingRoleId: string | null;
  holdingRoleTitle: string | null;
  inboxId: string;
  localPart: string;
  providerAccountType: string | null;
  safeToSendAt: Date | null;
  warmupHealthScore: number | null;
  warmupStartedAt: Date | null;
  warmupStatus: string;
}>;

export type CompanySendingDomainSnapshot = Readonly<{
  domainId: string;
  domainName: string;
  inboxes: readonly CompanySendingInboxSnapshot[];
  orderedAt: Date | null;
  status: string;
}>;

/**
 * The suppression list as the Company page shows it. Distinct from
 * `CompanySuppressionRecord`, which is the matching shape and deliberately
 * carries no display name or reason: what a check compares and what a CPL reads
 * are different things, and the check must not depend on the second.
 */
export type CompanySuppressionListEntry = Readonly<{
  displayName: string | null;
  identifiers: readonly Readonly<{ kind: string; normalizedValue: string }>[];
  reason: string;
  suppressionId: string;
}>;

export interface CompanyOverviewPort {
  readonly loadCompanySuppressionList: (
    companyId: string,
  ) => Promise<readonly CompanySuppressionListEntry[]>;
  readonly loadCompanyOverview: (
    slug: string,
  ) => Promise<CompanyOverviewSnapshot | null>;
  readonly loadCompanySendingInfrastructure: (
    companyId: string,
  ) => Promise<readonly CompanySendingDomainSnapshot[]>;
}

export type CompanyPageData = Readonly<{
  domains: readonly CompanySendingDomainSnapshot[];
  overview: CompanyOverviewSnapshot;
  suppressions: readonly CompanySuppressionListEntry[];
}>;

/**
 * A Company that does not resolve is `null` rather than an error: the slug in
 * the URL is operator input, and an archived client is a not-found rather than
 * a failure.
 */
export async function loadCompanyPage(
  companies: CompanyOverviewPort,
  slug: string,
): Promise<CompanyPageData | null> {
  const overview = await companies.loadCompanyOverview(slug);
  if (overview === null) return null;

  const domains = await companies.loadCompanySendingInfrastructure(
    overview.companyId,
  );
  const suppressions = await companies.loadCompanySuppressionList(
    overview.companyId,
  );
  return Object.freeze({ domains, overview, suppressions });
}
