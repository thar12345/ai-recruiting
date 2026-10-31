import type {
  CompanyFactsAdmitEndpoint,
  CompanyFactsAdmitOutcome,
  CompanyFactsClockPort,
  CompanyFactsProviderName,
  CompanyFactsProviderPort,
  CompanyFactsReserveOutcome,
  CompanyFactsView,
  CompanyHistoryWrite,
  CompanySnapshotWrite,
  SourcingRunScanCompanyFactsPorts,
  SourcingRunScanCompanyFactsStore,
} from "@provena/application";
// Type-only, like `sourcing-local-tools.ts`: the adapters themselves are
// `server-only` and are reached through the dynamic import below.
import type { ProfessionalSearchCallContext } from "@provena/integrations/crust";

import {
  sourcingCanaryHistoryWorstCaseCreditsPerCompany,
  sourcingCanarySnapshotWorstCaseCreditsPerCompany,
  type SourcingCanaryCreditLedger,
} from "./sourcing-canary-core.js";

/**
 * S7 (PRO-306). The company-facts ports a local canary or recorder hands
 * `runSourcingScanPage` and the `estimate_checklist` tool: the same two real
 * Crust adapters `apps/workflows/src/lib/sourcing-company-facts.ts` composes,
 * over an in-memory cache instead of `app.company_facts`, so nothing is
 * written to PostgreSQL. Mirrors that composition rather than importing it,
 * exactly as `sourcing-local-tools.ts` does for the chat tool ports.
 *
 * Every provider batch is reserved against the canary's own credit ledger at
 * its worst-case price before it is dispatched, and the unused part of the
 * reservation is returned once the provider reports what it cost. The
 * product's own gate (`admit_crust_token_rate`) paces company calls at 30 and
 * 15 requests a minute; the in-memory store below reproduces that spacing so a
 * fast local loop does not trip the provider's rate limit.
 */

/** A per-call budget comfortably inside `ensureCompanyFacts`'s 120 second
 * phase deadline, matching the workflows composition. */
const providerCallTimeoutMilliseconds = 30_000;

/** `admit_crust_token_rate`'s own spacing: 30 requests a minute for the
 * cheap snapshot lookup, 15 for the history enrichment. */
const admissionSpacingMilliseconds: Readonly<
  Record<CompanyFactsAdmitEndpoint, number>
> = Object.freeze({ company_enrich: 4_000, company_search: 2_000 });

const snapshotFreshMilliseconds = 30 * 24 * 60 * 60 * 1000;
/** `reserve_company_fact_fetches`' per-run history budget. */
const historyBudgetPerRun = 100;

export interface LocalCompanyFactsCounters {
  /** History (`/company/enrich`) calls dispatched. */
  readonly historyCalls: () => number;
  /** Credits the provider reported, in milli-credits. */
  readonly reportedCreditsMilli: () => number;
  /** Batches the canary's own ledger refused before dispatch. */
  readonly refusedBatches: () => number;
  /** Snapshot (`/company/search`) calls dispatched. */
  readonly snapshotCalls: () => number;
}

export interface InMemoryCompanyFactsStore extends SourcingRunScanCompanyFactsStore {
  /** Distinct companies with a stored snapshot. */
  readonly snapshotCount: () => number;
}

export function createInMemoryCompanyFactsStore(
  clock: CompanyFactsClockPort,
): InMemoryCompanyFactsStore {
  const facts = new Map<string, CompanyFactsView>();
  const historyRequestedByRun = new Map<string, Set<string>>();
  const lastAdmissionAt = new Map<CompanyFactsAdmitEndpoint, number>();

  const blank = (providerCompanyId: string): CompanyFactsView =>
    Object.freeze({
      acquisitionStatus: null,
      fundingRounds: Object.freeze([]),
      growthPctTwelveMonthToday: null,
      headcountTotal: null,
      history: Object.freeze([]),
      historyStatus: "none" as const,
      ipoOn: null,
      lastFundraiseOn: null,
      lastRoundType: null,
      provider: "crust" as const,
      providerCompanyId,
      snapshotObservedAt: null,
      totalInvestmentUsd: null,
      yearFounded: null,
    });

  return Object.freeze({
    admitCompanyFactFetch: async (
      _jobId: string,
      _claimToken: string,
      endpoint: CompanyFactsAdmitEndpoint,
    ): Promise<CompanyFactsAdmitOutcome> => {
      const now = clock.now().getTime();
      const last = lastAdmissionAt.get(endpoint);
      const spacing = admissionSpacingMilliseconds[endpoint];
      if (last !== undefined && now < last + spacing) {
        return Object.freeze({
          nextEligibleAt: new Date(last + spacing).toISOString(),
          outcome: "waiting" as const,
        });
      }
      lastAdmissionAt.set(endpoint, now);
      return Object.freeze({ outcome: "admitted" as const });
    },
    loadCompanyFacts: async (
      _provider: CompanyFactsProviderName,
      companyIds: readonly string[],
    ) => {
      const result = new Map<string, CompanyFactsView>();
      for (const id of companyIds) {
        const existing = facts.get(id);
        if (existing !== undefined) result.set(id, existing);
      }
      return result as ReadonlyMap<string, CompanyFactsView>;
    },
    recordHistory: async (params: {
      companyId: string;
      status: "complete" | "unavailable";
      write: CompanyHistoryWrite | null;
    }) => {
      const existing = facts.get(params.companyId) ?? blank(params.companyId);
      facts.set(
        params.companyId,
        Object.freeze({
          ...existing,
          fundingRounds:
            params.write === null
              ? existing.fundingRounds
              : Object.freeze(
                  [...params.write.rounds].sort(
                    (left, right) =>
                      left.announcedOn.localeCompare(right.announcedOn) ||
                      left.roundType.localeCompare(right.roundType),
                  ),
                ),
          history: Object.freeze(params.write?.history ?? existing.history),
          historyStatus: params.status,
        }),
      );
    },
    recordSnapshots: async (params: {
      snapshots: readonly CompanySnapshotWrite[];
    }) => {
      const observedAt = clock.now().toISOString();
      for (const snapshot of params.snapshots) {
        const existing =
          facts.get(snapshot.providerCompanyId) ??
          blank(snapshot.providerCompanyId);
        facts.set(
          snapshot.providerCompanyId,
          Object.freeze({
            ...existing,
            acquisitionStatus: snapshot.acquisitionStatus,
            growthPctTwelveMonthToday: snapshot.growthPctTwelveMonthToday,
            headcountTotal: snapshot.headcountTotal,
            ipoOn: snapshot.ipoOn,
            lastFundraiseOn: snapshot.lastFundraiseOn,
            lastRoundType: snapshot.lastRoundType,
            snapshotObservedAt: observedAt,
            totalInvestmentUsd: snapshot.totalInvestmentUsd,
            yearFounded: snapshot.yearFounded,
          }),
        );
      }
    },
    reserveHistory: async (params: {
      companyIds: readonly string[];
      runId: string;
    }) => {
      const requested =
        historyRequestedByRun.get(params.runId) ?? new Set<string>();
      historyRequestedByRun.set(params.runId, requested);
      const outcomes = new Map<string, CompanyFactsReserveOutcome>();
      for (const id of params.companyIds) {
        const existing = facts.get(id);
        if (existing?.historyStatus === "complete") {
          outcomes.set(id, "fresh");
        } else if (
          !requested.has(id) &&
          requested.size >= historyBudgetPerRun
        ) {
          outcomes.set(id, "pending_elsewhere");
        } else {
          requested.add(id);
          outcomes.set(id, "reserve");
        }
      }
      return outcomes as ReadonlyMap<string, CompanyFactsReserveOutcome>;
    },
    reserveSnapshots: async (params: { companyIds: readonly string[] }) => {
      const now = clock.now().getTime();
      const outcomes = new Map<string, CompanyFactsReserveOutcome>();
      for (const id of params.companyIds) {
        const observedAt = facts.get(id)?.snapshotObservedAt ?? null;
        outcomes.set(
          id,
          observedAt !== null &&
            Date.parse(observedAt) > now - snapshotFreshMilliseconds
            ? "fresh"
            : "reserve",
        );
      }
      return outcomes as ReadonlyMap<string, CompanyFactsReserveOutcome>;
    },
    snapshotCount: () =>
      [...facts.values()].filter((view) => view.snapshotObservedAt !== null)
        .length,
  });
}

/**
 * Wraps a provider so each batch is reserved against the ledger at its
 * worst-case price before it is dispatched. A refused batch is not sent: it
 * answers with no results, which `ensureCompanyFacts` records as unavailable
 * history or leaves as an unfetched snapshot -- the evaluator then bands the
 * affected rows honestly -- rather than throwing and failing the whole scan
 * page over a budget the canary chose.
 */
export function ledgerGatedCompanyFactsProvider(
  inner: CompanyFactsProviderPort,
  ledger: SourcingCanaryCreditLedger,
): Readonly<{
  counters: LocalCompanyFactsCounters;
  provider: CompanyFactsProviderPort;
}> {
  let snapshotCalls = 0;
  let historyCalls = 0;
  let refusedBatches = 0;
  let reportedCreditsMilli = 0;

  const provider: CompanyFactsProviderPort = Object.freeze({
    enrich: async (companyIds: readonly string[]) => {
      const reserved =
        companyIds.length * sourcingCanaryHistoryWorstCaseCreditsPerCompany;
      if (!ledger.reserveSearchCall(reserved)) {
        refusedBatches += 1;
        return Object.freeze({ creditsUsedMilli: 0, results: [] });
      }
      historyCalls += 1;
      // A thrown call is an unknown outcome and keeps the whole reservation
      // charged: the ledger is only settled from a reported figure.
      const response = await inner.enrich(companyIds);
      ledger.settleSearchCall(
        reserved,
        response.creditsUsedMilli === null
          ? null
          : response.creditsUsedMilli / 1000,
      );
      reportedCreditsMilli += response.creditsUsedMilli ?? 0;
      return response;
    },
    searchByIds: async (companyIds: readonly string[]) => {
      const reserved =
        companyIds.length * sourcingCanarySnapshotWorstCaseCreditsPerCompany;
      if (!ledger.reserveSearchCall(reserved)) {
        refusedBatches += 1;
        return Object.freeze({ creditsUsedMilli: 0, results: [] });
      }
      snapshotCalls += 1;
      const response = await inner.searchByIds(companyIds);
      ledger.settleSearchCall(
        reserved,
        response.creditsUsedMilli === null
          ? null
          : response.creditsUsedMilli / 1000,
      );
      reportedCreditsMilli += response.creditsUsedMilli ?? 0;
      return response;
    },
  });

  return Object.freeze({
    counters: Object.freeze({
      historyCalls: () => historyCalls,
      refusedBatches: () => refusedBatches,
      reportedCreditsMilli: () => reportedCreditsMilli,
      snapshotCalls: () => snapshotCalls,
    }),
    provider,
  });
}

export interface LocalCompanyFacts {
  readonly counters: LocalCompanyFactsCounters;
  readonly ports: SourcingRunScanCompanyFactsPorts;
  readonly store: InMemoryCompanyFactsStore;
}

/** The real-clock `{now, sleep}` an ensure pass needs. */
export const systemCompanyFactsClock: CompanyFactsClockPort = Object.freeze({
  now: () => new Date(),
  sleep: (milliseconds: number) =>
    new Promise<void>((resolve) => setTimeout(resolve, milliseconds)),
});

/**
 * Composes the bundle from any provider, ledger and clock -- the seam the
 * unit tests drive with fakes. `createLocalCompanyFacts` below supplies the
 * real Crust provider.
 */
export function composeLocalCompanyFacts(
  provider: CompanyFactsProviderPort,
  ledger: SourcingCanaryCreditLedger,
  clock: CompanyFactsClockPort = systemCompanyFactsClock,
  existingStore?: InMemoryCompanyFactsStore,
): LocalCompanyFacts {
  const gated = ledgerGatedCompanyFactsProvider(provider, ledger);
  const store = existingStore ?? createInMemoryCompanyFactsStore(clock);
  return Object.freeze({
    counters: gated.counters,
    ports: Object.freeze({ clock, provider: gated.provider, store }),
    store,
  });
}

/** The application carries every provider's company id as text; a Crust id is
 * the positive integer it spells. */
function crustCompanyIds(companyIds: readonly string[]): readonly number[] {
  return companyIds.flatMap((id) => {
    const parsed = Number(id);
    return Number.isSafeInteger(parsed) && parsed > 0 ? [parsed] : [];
  });
}

/** The real provider: the two Crust adapters behind one API key. */
export async function createLocalCompanyFactsProvider(
  apiKey: string,
): Promise<CompanyFactsProviderPort> {
  // Dynamic for the same reason as `sourcing-local-tools.ts`: the adapters
  // begin with `import "server-only"`.
  const { createCrustCompanyEnrich, createCrustCompanySearchByIds } =
    await import("@provena/integrations/crust");
  const searchByIdsPort = createCrustCompanySearchByIds({
    apiKey,
    fetchApi: fetch,
  });
  const enrichPort = createCrustCompanyEnrich({ apiKey, fetchApi: fetch });

  const callContext = (): ProfessionalSearchCallContext =>
    Object.freeze({
      correlationId: crypto.randomUUID(),
      deadline: new Date(Date.now() + providerCallTimeoutMilliseconds),
    });

  return Object.freeze({
    enrich: async (companyIds: readonly string[]) => {
      const result = await enrichPort.enrich(
        crustCompanyIds(companyIds),
        callContext(),
      );
      return Object.freeze({
        creditsUsedMilli: result.creditsUsedMilli,
        results: result.results.map((history): CompanyHistoryWrite => ({
          ...history,
          providerCompanyId: String(history.providerCompanyId),
        })),
      });
    },
    searchByIds: async (companyIds: readonly string[]) => {
      const result = await searchByIdsPort.searchByIds(
        crustCompanyIds(companyIds),
        callContext(),
      );
      return Object.freeze({
        creditsUsedMilli: result.creditsUsedMilli,
        results: result.results.map((snapshot): CompanySnapshotWrite => ({
          ...snapshot,
          provider: "crust",
          providerCompanyId: String(snapshot.providerCompanyId),
        })),
      });
    },
  });
}

export async function createLocalCompanyFacts(
  apiKey: string,
  ledger: SourcingCanaryCreditLedger,
  existingStore?: InMemoryCompanyFactsStore,
): Promise<LocalCompanyFacts> {
  return composeLocalCompanyFacts(
    await createLocalCompanyFactsProvider(apiKey),
    ledger,
    systemCompanyFactsClock,
    existingStore,
  );
}
