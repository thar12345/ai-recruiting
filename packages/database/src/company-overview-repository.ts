import type {
  CompanyOverviewPort,
  CompanySuppressionListEntry,
  CompanyOverviewSnapshot,
  CompanySendingDomainSnapshot,
  CompanySendingInboxSnapshot,
} from "@provena/application";
import {
  isSendingDomainStatus,
  type SendingDomainStatus,
} from "@provena/domain";

/**
 * Adapt the guarded Company reads to the application port. The functions are
 * the authority; this adapter refuses a row it cannot describe rather than
 * rendering a Company it only half understands.
 */

export type CompanyOverviewQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type CompanyOverviewErrorFactory = () => Error;

export type CompanyOverviewActorSession = Readonly<{
  authUserId: string;
  memberId: string;
}>;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function rows(value: unknown): readonly Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is Record<string, unknown> => isRecord(entry))
    : [];
}

function readUuid(value: unknown): string | null {
  return typeof value === "string" && canonicalUuidPattern.test(value)
    ? value.toLowerCase()
    : null;
}

function readText(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function readSmallInt(value: unknown): number | null {
  if (typeof value === "number" && Number.isSafeInteger(value)) return value;
  if (typeof value === "string" && /^-?\d+$/u.test(value)) {
    const parsed = Number.parseInt(value, 10);
    return Number.isSafeInteger(parsed) ? parsed : null;
  }
  return null;
}

function readDate(value: unknown): Date | null {
  if (value instanceof Date) return value;
  if (typeof value === "string") {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
}

export function createCompanyOverviewRepository(
  execute: CompanyOverviewQueryExecutor,
  createError: CompanyOverviewErrorFactory,
  session: CompanyOverviewActorSession,
): CompanyOverviewPort {
  async function loadCompanyOverview(
    slug: string,
  ): Promise<CompanyOverviewSnapshot | null> {
    const result = await execute`
      select
        loaded.company_id as "companyId",
        loaded.company_name as "companyName",
        loaded.company_slug as "companySlug",
        loaded.company_status as "companyStatus",
        loaded.primary_domain as "primaryDomain"
      from private.load_company_overview(
        ${session.memberId}::uuid,
        ${session.authUserId}::uuid,
        ${slug}
      ) as loaded
    `;

    const row = rows(result).at(0);
    if (row === undefined) return null;

    const companyId = readUuid(row.companyId);
    const name = readText(row.companyName);
    const companySlug = readText(row.companySlug);
    const status = readText(row.companyStatus);
    if (
      companyId === null ||
      name === null ||
      companySlug === null ||
      status === null
    ) {
      throw createError();
    }

    return Object.freeze({
      companyId,
      name,
      primaryDomain: readText(row.primaryDomain),
      slug: companySlug,
      status,
    });
  }

  async function loadCompanySendingInfrastructure(
    companyId: string,
  ): Promise<readonly CompanySendingDomainSnapshot[]> {
    const result = await execute`
      select
        loaded.domain_id as "domainId",
        loaded.domain_name as "domainName",
        loaded.domain_status as "domainStatus",
        loaded.domain_ordered_at as "domainOrderedAt",
        loaded.domain_failure_code as "domainFailureCode",
        loaded.inbox_id as "inboxId",
        loaded.inbox_local_part as "inboxLocalPart",
        loaded.inbox_email as "inboxEmail",
        loaded.inbox_warmup_status as "inboxWarmupStatus",
        loaded.inbox_warmup_started_at as "inboxWarmupStartedAt",
        loaded.inbox_warmup_health_score as "inboxWarmupHealthScore",
        loaded.inbox_safe_to_send_at as "inboxSafeToSendAt",
        loaded.inbox_first_name as "inboxFirstName",
        loaded.inbox_last_name as "inboxLastName",
        loaded.holding_role_id as "holdingRoleId",
        loaded.holding_role_title as "holdingRoleTitle",
        loaded.inbox_released_at as "inboxReleasedAt"
      from private.load_company_sending_infrastructure(
        ${session.memberId}::uuid,
        ${session.authUserId}::uuid,
        ${companyId}::uuid
      ) as loaded
    `;

    // The read returns one row per inbox with its domain repeated, and a domain
    // with no inbox arrives as a single row whose inbox columns are null.
    const domains = new Map<
      string,
      {
        domainName: string;
        failureCode: string | null;
        inboxes: CompanySendingInboxSnapshot[];
        orderedAt: Date | null;
        status: SendingDomainStatus;
      }
    >();

    for (const row of rows(result)) {
      const domainId = readUuid(row.domainId);
      const domainName = readText(row.domainName);
      const status = row.domainStatus;
      if (
        domainId === null ||
        domainName === null ||
        !isSendingDomainStatus(status)
      ) {
        throw createError();
      }

      let domain = domains.get(domainId);
      if (domain === undefined) {
        domain = {
          domainName,
          failureCode: readText(row.domainFailureCode),
          inboxes: [],
          orderedAt: readDate(row.domainOrderedAt),
          status,
        };
        domains.set(domainId, domain);
      }

      const inboxId = readUuid(row.inboxId);
      if (inboxId === null) continue;

      const localPart = readText(row.inboxLocalPart);
      const email = readText(row.inboxEmail);
      const warmupStatus = readText(row.inboxWarmupStatus);
      const firstName = readText(row.inboxFirstName);
      const lastName = readText(row.inboxLastName);
      // A domain belongs to exactly one Role, and the loader joins that Role
      // rather than leaving it outer, so a mailbox without a holder is a
      // contradiction rather than a spare.
      const holdingRoleId = readUuid(row.holdingRoleId);
      const holdingRoleTitle = readText(row.holdingRoleTitle);
      // Reading an unreadable release time as "not released" would list a
      // mailbox its Role no longer holds as ready to send.
      const releasedAt = readDate(row.inboxReleasedAt);
      if (
        (releasedAt === null && row.inboxReleasedAt !== null) ||
        holdingRoleId === null ||
        holdingRoleTitle === null ||
        localPart === null ||
        email === null ||
        warmupStatus === null ||
        firstName === null ||
        lastName === null
      ) {
        throw createError();
      }

      domain.inboxes.push(
        Object.freeze({
          email,
          firstName,
          holdingRoleId,
          holdingRoleTitle,
          inboxId,
          lastName,
          localPart,
          releasedAt,
          safeToSendAt: readDate(row.inboxSafeToSendAt),
          warmupHealthScore: readSmallInt(row.inboxWarmupHealthScore),
          warmupStartedAt: readDate(row.inboxWarmupStartedAt),
          warmupStatus,
        }),
      );
    }

    return Object.freeze(
      [...domains.entries()].map(([domainId, domain]) =>
        Object.freeze({
          domainId,
          domainName: domain.domainName,
          failureCode: domain.failureCode,
          inboxes: Object.freeze(domain.inboxes),
          orderedAt: domain.orderedAt,
          status: domain.status,
        }),
      ),
    );
  }

  async function loadCompanySuppressionList(
    companyId: string,
  ): Promise<readonly CompanySuppressionListEntry[]> {
    const result = await execute`
      select
        found.suppression_id as "suppressionId",
        found.display_name as "displayName",
        found.reason as "reason",
        found.identifier_kind as "identifierKind",
        found.identifier_normalized_value as "identifierNormalizedValue"
      from private.find_active_company_suppressions(
        ${session.memberId}::uuid,
        ${session.authUserId}::uuid,
        ${companyId}::uuid
      ) as found
    `;

    const entries = new Map<
      string,
      {
        displayName: string | null;
        identifiers: { kind: string; normalizedValue: string }[];
        reason: string;
      }
    >();

    for (const row of rows(result)) {
      const suppressionId = readUuid(row.suppressionId);
      const reason = readText(row.reason);
      const kind = readText(row.identifierKind);
      const normalizedValue = readText(row.identifierNormalizedValue);
      if (
        suppressionId === null ||
        reason === null ||
        kind === null ||
        normalizedValue === null
      ) {
        throw createError();
      }

      const existing = entries.get(suppressionId);
      if (existing === undefined) {
        entries.set(suppressionId, {
          displayName: readText(row.displayName),
          identifiers: [{ kind, normalizedValue }],
          reason,
        });
      } else {
        existing.identifiers.push({ kind, normalizedValue });
      }
    }

    return Object.freeze(
      [...entries.entries()].map(([suppressionId, entry]) =>
        Object.freeze({
          displayName: entry.displayName,
          identifiers: Object.freeze(
            entry.identifiers.map((identifier) => Object.freeze(identifier)),
          ),
          reason: entry.reason,
          suppressionId,
        }),
      ),
    );
  }

  return Object.freeze({
    loadCompanyOverview,
    loadCompanySendingInfrastructure,
    loadCompanySuppressionList,
  });
}
