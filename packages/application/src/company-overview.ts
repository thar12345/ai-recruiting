import type { SendingDomainStatus } from "@provena/domain";

/**
 * The Company page's read surface.
 *
 * The register shows a client's sending assets: each domain, its mailboxes, and
 * the Role that owns them. Ownership is read from the domain rather than
 * inferred from a campaign version, because a version keeps naming a mailbox
 * after the fact and would report the wrong Role.
 */

export type CompanyOverviewSnapshot = Readonly<{
  companyId: string;
  name: string;
  primaryDomain: string | null;
  slug: string;
  status: string;
}>;

export type CompanySendingInboxSnapshot = Readonly<{
  email: string;
  firstName: string;
  holdingRoleId: string;
  holdingRoleTitle: string;
  inboxId: string;
  lastName: string;
  localPart: string;
  /**
   * When archiving the holding Role released this mailbox, null while the Role
   * still holds it. A released mailbox keeps its row, warm-up status and any
   * provider setup it had, so its warm-up status says nothing about whether
   * anything sends from it.
   */
  releasedAt: Date | null;
  safeToSendAt: Date | null;
  warmupHealthScore: number | null;
  warmupStartedAt: Date | null;
  warmupStatus: string;
}>;

export type CompanySendingDomainSnapshot = Readonly<{
  domainId: string;
  domainName: string;
  /**
   * Why the order failed, on the same terms as the Role's own snapshot: null
   * while the domain has not failed, and null for a failure the loader cannot
   * yet describe.
   */
  failureCode: string | null;
  inboxes: readonly CompanySendingInboxSnapshot[];
  orderedAt: Date | null;
  status: SendingDomainStatus;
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
