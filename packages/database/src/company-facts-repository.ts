import type {
  CompanyFactsAdmitEndpoint,
  CompanyFactsAdmitOutcome,
  CompanyFactsProviderName,
  CompanyFactsReserveOutcome,
  CompanyFactsStorePort,
  CompanyFactsView,
  CompanyFundingRound,
  CompanyHistoryWrite,
  CompanySnapshotWrite,
} from "@provena/application";

/**
 * Adapts the S3 (PRO-302) worker-only company-facts doors in `private` to
 * the application `CompanyFactsStorePort`. The doors are keyed by provider
 * and a text company id: snapshots are read and reserved for the provider the
 * caller names (`crust` or `exa`), while history (Crust only; Exa returns none)
 * names `crust`. Following `sourcing-run-repository.ts`'s own `execute`
 * tagged-template convention.
 */

/**
 * The full worker-only surface `packages/database/src/client.ts` exposes on
 * `Database`: every `CompanyFactsStorePort` method but `admit` (which needs a
 * job/claim scope bound once per page, not threaded through the port), plus
 * that flat admission call and the separate S2 credit-recording door.
 * Mirrors `SourcingProfileRedactionStore`'s own "maintenance-only interface
 * with no application-layer port of its own" shape.
 */
export interface CompanyFactsMaintenanceStore extends Omit<
  CompanyFactsStorePort,
  "admit"
> {
  readonly admitCompanyFactFetch: (
    jobId: string,
    claimToken: string,
    endpoint: CompanyFactsAdmitEndpoint,
  ) => Promise<CompanyFactsAdmitOutcome>;
  readonly recordCompanyCreditsUsed: (
    params: Readonly<{
      claimToken: string;
      companyCreditsUsedMilli: number;
      jobId: string;
      pageId: string;
    }>,
  ) => Promise<boolean>;
}

export type CompanyFactsQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type ErrorFactory = () => Error;

function asRows(value: unknown): readonly Record<string, unknown>[] {
  return Array.isArray(value) ? (value as Record<string, unknown>[]) : [];
}

function normalizeUuid(value: string): string | null {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(
    value,
  )
    ? value
    : null;
}

/** Basis points (percent * 100) -> percent, one decimal, or null. */
function bpToPercent(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.round((value / 100) * 10) / 10;
}

function toDateString(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "string" && value.length > 0) return value.slice(0, 10);
  return null;
}

/** A bigint column arrives as a number, a bigint or a numeric string depending
 * on the driver; anything else (or a non-finite value) is null. */
function toNullableNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function toFundingRounds(value: unknown): readonly CompanyFundingRound[] {
  if (!Array.isArray(value)) return Object.freeze([]);
  const rounds: CompanyFundingRound[] = [];
  for (const entry of value as readonly Record<string, unknown>[]) {
    const announcedOn = toDateString(entry?.announcedOn);
    const roundType = entry?.roundType;
    if (
      announcedOn === null ||
      typeof roundType !== "string" ||
      roundType === ""
    ) {
      continue;
    }
    rounds.push(
      Object.freeze({
        amountUsd: toNullableNumber(entry.amountUsd),
        announcedOn,
        roundType,
      }),
    );
  }
  return Object.freeze(rounds);
}

function rowToFactsView(
  row: Record<string, unknown>,
  provider: CompanyFactsProviderName,
): CompanyFactsView {
  const historyPoints = Array.isArray(row.historyPoints)
    ? (row.historyPoints as readonly Record<string, unknown>[])
    : [];
  return Object.freeze({
    acquisitionStatus:
      typeof row.acquisitionStatus === "string" ? row.acquisitionStatus : null,
    description:
      typeof row.description === "string" && row.description !== ""
        ? row.description
        : null,
    descriptionObservedAt:
      row.descriptionObservedAt instanceof Date
        ? row.descriptionObservedAt.toISOString()
        : typeof row.descriptionObservedAt === "string" &&
            row.descriptionObservedAt !== ""
          ? row.descriptionObservedAt
          : null,
    fundingRounds: toFundingRounds(row.fundingRounds),
    growthPctTwelveMonthToday: bpToPercent(row.headcountGrowth12mBp),
    headcountTotal: toNullableNumber(row.headcountTotal),
    history: Object.freeze(
      historyPoints
        .map((point) => {
          const observedOn = toDateString(point.observedOn);
          const headcount = point.headcount;
          if (observedOn === null || typeof headcount !== "number") return null;
          return Object.freeze({ headcount, observedOn });
        })
        .filter((point): point is NonNullable<typeof point> => point !== null),
    ),
    historyStatus:
      row.historyStatus === "pending" ||
      row.historyStatus === "complete" ||
      row.historyStatus === "unavailable"
        ? row.historyStatus
        : "none",
    ipoOn: toDateString(row.ipoOn),
    lastFundraiseOn: toDateString(row.lastFundraiseOn),
    lastRoundType:
      typeof row.lastRoundType === "string" && row.lastRoundType !== ""
        ? row.lastRoundType
        : null,
    provider,
    providerCompanyId: String(row.providerCompanyId),
    snapshotObservedAt:
      row.snapshotObservedAt instanceof Date
        ? row.snapshotObservedAt.toISOString()
        : typeof row.snapshotObservedAt === "string"
          ? row.snapshotObservedAt
          : null,
    totalInvestmentUsd:
      typeof row.totalInvestmentUsd === "number" ||
      typeof row.totalInvestmentUsd === "bigint"
        ? Number(row.totalInvestmentUsd)
        : typeof row.totalInvestmentUsd === "string"
          ? Number(row.totalInvestmentUsd)
          : null,
    yearFounded: typeof row.yearFounded === "number" ? row.yearFounded : null,
  });
}

function snapshotToWireRow(
  snapshot: CompanySnapshotWrite,
): Readonly<Record<string, unknown>> {
  const toBp = (percent: number | null): number | null =>
    percent === null ? null : Math.round(percent * 100);
  return Object.freeze({
    acquisitionStatus: snapshot.acquisitionStatus,
    description: snapshot.description ?? null,
    headcountGrowth12mBp: toBp(snapshot.growthPctTwelveMonthToday),
    headcountTotal: snapshot.headcountTotal,
    ipoOn: snapshot.ipoOn,
    lastFundraiseOn: snapshot.lastFundraiseOn,
    lastRoundType: snapshot.lastRoundType,
    matched: snapshot.matched ?? true,
    name: snapshot.name,
    logoUrl: snapshot.logoUrl ?? null,
    provider: snapshot.provider,
    providerCompanyId: snapshot.providerCompanyId,
    totalInvestmentUsd: snapshot.totalInvestmentUsd,
    yearFounded: snapshot.yearFounded,
  });
}

export function createCompanyFactsRepository(
  execute: CompanyFactsQueryExecutor,
  createError: ErrorFactory = () =>
    new Error("Company facts database unavailable."),
): CompanyFactsMaintenanceStore {
  return Object.freeze({
    admitCompanyFactFetch: createCompanyFactsAdmitForJobExecutor(
      execute,
      createError,
    ),

    async recordCompanyCreditsUsed(
      params: Parameters<
        CompanyFactsMaintenanceStore["recordCompanyCreditsUsed"]
      >[0],
    ): Promise<boolean> {
      try {
        const jobId = normalizeUuid(params.jobId);
        const claimToken = normalizeUuid(params.claimToken);
        const pageId = normalizeUuid(params.pageId);
        if (jobId === null || claimToken === null || pageId === null) {
          return false;
        }
        const rows = asRows(
          await execute`
          select private.record_company_credits_used(
            ${jobId}::pg_catalog.uuid,
            ${claimToken}::pg_catalog.uuid,
            ${pageId}::pg_catalog.uuid,
            ${params.companyCreditsUsedMilli}::pg_catalog.int8
          ) as recorded
        `,
        );
        return rows[0]?.recorded === true;
      } catch {
        throw createError();
      }
    },

    async loadCompanyFacts(
      provider: CompanyFactsProviderName,
      companyIds: readonly string[],
    ): Promise<ReadonlyMap<string, CompanyFactsView>> {
      try {
        if (companyIds.length === 0) return new Map();
        const rows = asRows(
          await execute`
          select provider_company_id as "providerCompanyId",
            name, year_founded as "yearFounded",
            acquisition_status as "acquisitionStatus", ipo_on as "ipoOn",
            total_investment_usd as "totalInvestmentUsd",
            headcount_growth_12m_bp as "headcountGrowth12mBp",
            snapshot_observed_at as "snapshotObservedAt",
            history_status as "historyStatus",
            history_points as "historyPoints",
            headcount_total as "headcountTotal",
            last_round_type as "lastRoundType",
            last_fundraise_on as "lastFundraiseOn",
            funding_rounds as "fundingRounds",
            description,
            description_observed_at as "descriptionObservedAt"
          from private.load_company_facts(
            ${provider}::pg_catalog.text,
            ${[...companyIds]}::pg_catalog.text[]
          )
        `,
        );
        const result = new Map<string, CompanyFactsView>();
        for (const row of rows) {
          const view = rowToFactsView(row, provider);
          result.set(view.providerCompanyId, view);
        }
        return result;
      } catch {
        throw createError();
      }
    },

    async recordHistory(
      params: Parameters<CompanyFactsStorePort["recordHistory"]>[0],
    ): Promise<void> {
      try {
        const jobId = normalizeUuid(params.jobId);
        const claimToken = normalizeUuid(params.claimToken);
        if (jobId === null || claimToken === null) return;
        const write: CompanyHistoryWrite | null = params.write;
        await execute`
          select private.record_company_history(
            ${jobId}::pg_catalog.uuid,
            ${claimToken}::pg_catalog.uuid,
            'crust'::pg_catalog.text,
            ${params.companyId}::pg_catalog.text,
            ${JSON.stringify(write?.history ?? [])}::jsonb,
            ${JSON.stringify(write?.rounds ?? [])}::jsonb,
            ${params.status}::text
          )
        `;
      } catch {
        throw createError();
      }
    },

    async recordSnapshots(
      params: Parameters<CompanyFactsStorePort["recordSnapshots"]>[0],
    ): Promise<void> {
      try {
        const jobId = normalizeUuid(params.jobId);
        const claimToken = normalizeUuid(params.claimToken);
        if (jobId === null || claimToken === null) return;
        const wireRows = params.snapshots.map(snapshotToWireRow);
        await execute`
          select private.record_company_fact_snapshots(
            ${jobId}::pg_catalog.uuid,
            ${claimToken}::pg_catalog.uuid,
            ${JSON.stringify(wireRows)}::jsonb
          )
        `;
      } catch {
        throw createError();
      }
    },

    async reserveHistory(
      params: Parameters<CompanyFactsStorePort["reserveHistory"]>[0],
    ): Promise<ReadonlyMap<string, CompanyFactsReserveOutcome>> {
      try {
        const jobId = normalizeUuid(params.jobId);
        const claimToken = normalizeUuid(params.claimToken);
        const runId = normalizeUuid(params.runId);
        const result = new Map<string, CompanyFactsReserveOutcome>();
        if (jobId === null || claimToken === null || runId === null) {
          for (const id of params.companyIds)
            result.set(id, "pending_elsewhere");
          return result;
        }
        const rows = asRows(
          await execute`
          select company_id as "companyId", outcome
          from private.reserve_company_fact_fetches(
            ${jobId}::pg_catalog.uuid,
            ${claimToken}::pg_catalog.uuid,
            'crust'::pg_catalog.text,
            ${[...params.companyIds]}::pg_catalog.text[],
            'history'::text,
            ${runId}::pg_catalog.uuid
          )
        `,
        );
        for (const row of rows) {
          const outcome = row.outcome;
          if (
            outcome === "reserve" ||
            outcome === "fresh" ||
            outcome === "pending_elsewhere"
          ) {
            result.set(String(row.companyId), outcome);
          }
        }
        return result;
      } catch {
        throw createError();
      }
    },

    async reserveSnapshots(
      params: Parameters<CompanyFactsStorePort["reserveSnapshots"]>[0],
    ): Promise<ReadonlyMap<string, CompanyFactsReserveOutcome>> {
      try {
        const jobId = normalizeUuid(params.jobId);
        const claimToken = normalizeUuid(params.claimToken);
        const result = new Map<string, CompanyFactsReserveOutcome>();
        if (jobId === null || claimToken === null) {
          for (const id of params.companyIds)
            result.set(id, "pending_elsewhere");
          return result;
        }
        const rows = asRows(
          await execute`
          select company_id as "companyId", outcome
          from private.reserve_company_fact_fetches(
            ${jobId}::pg_catalog.uuid,
            ${claimToken}::pg_catalog.uuid,
            ${params.provider}::pg_catalog.text,
            ${[...params.companyIds]}::pg_catalog.text[],
            ${params.kind ?? "snapshot"}::pg_catalog.text,
            null::pg_catalog.uuid
          )
        `,
        );
        for (const row of rows) {
          const outcome = row.outcome;
          if (
            outcome === "reserve" ||
            outcome === "fresh" ||
            outcome === "pending_elsewhere"
          ) {
            result.set(String(row.companyId), outcome);
          }
        }
        return result;
      } catch {
        throw createError();
      }
    },
  });
}

/**
 * `apps/workflows`' composition binds `jobId`/`claimToken` once per page into
 * a job-scoped `admit(endpoint)` closure matching `CompanyFactsStorePort`'s
 * own shape (`admit: (endpoint) => database.admitCompanyFactFetch(jobId,
 * claimToken, endpoint)`) before handing the composed store to
 * `ensureCompanyFacts`.
 */
function createCompanyFactsAdmitForJobExecutor(
  execute: CompanyFactsQueryExecutor,
  createError: ErrorFactory,
): CompanyFactsMaintenanceStore["admitCompanyFactFetch"] {
  return async (
    jobId: string,
    claimToken: string,
    endpoint: CompanyFactsAdmitEndpoint,
  ) => {
    try {
      const normalizedJobId = normalizeUuid(jobId);
      const normalizedClaimToken = normalizeUuid(claimToken);
      if (normalizedJobId === null || normalizedClaimToken === null) {
        return Object.freeze({ outcome: "not_entitled" as const });
      }
      const rows = asRows(
        await execute`
        select outcome, next_eligible_at as "nextEligibleAt"
        from private.admit_company_fact_fetch(
          ${normalizedJobId}::pg_catalog.uuid,
          ${normalizedClaimToken}::pg_catalog.uuid,
          ${endpoint}::text
        )
      `,
      );
      const row = rows[0];
      if (
        row === undefined ||
        (row.outcome !== "admitted" && row.outcome !== "waiting")
      ) {
        return Object.freeze({ outcome: "not_entitled" as const });
      }
      if (row.outcome === "waiting") {
        const nextEligibleAt =
          row.nextEligibleAt instanceof Date
            ? row.nextEligibleAt.toISOString()
            : String(row.nextEligibleAt);
        return Object.freeze({ nextEligibleAt, outcome: "waiting" as const });
      }
      return Object.freeze({ outcome: "admitted" as const });
    } catch {
      throw createError();
    }
  };
}
