import {
  createSourcingChatToolExecutor,
  unavailableSourcingExploreValues,
  unavailableSourcingFindCompanies,
  unavailableSourcingPeoplePreview,
  unavailableSourcingResolve,
  unavailableSourcingRunSearch,
  type SourcingChatToolExecutorPort,
  type SourcingExploreValuesCallContext,
  type SourcingExploreValuesOutcome,
  type SourcingExploreValuesPort,
  type SourcingExploreValuesRequest,
  type SourcingFindCompaniesCallContext,
  type SourcingFindCompaniesCompany,
  type SourcingFindCompaniesOutcome,
  type SourcingFindCompaniesPort,
  type SourcingFindCompaniesRequest,
  type SourcingPeoplePreviewCallContext,
  type SourcingPeoplePreviewOutcome,
  type SourcingPeoplePreviewPort,
  type SourcingPeoplePreviewRequest,
  type SourcingResolveCallContext,
  type SourcingResolvePort,
  type SourcingRunSearchCallContext,
  type SourcingRunSearchOutcome,
  type SourcingRunSearchPort,
  type SourcingRunSearchRequest,
} from "@provena/application";
import {
  isCanonicalWireLiteral,
  sourcingFieldCatalogRow,
  sourcingSearchSpecSchema,
  type SourcingResolveKind,
  type SourcingSearchSpec,
} from "@provena/contracts";
// Type-only: erased at build time, so this never triggers the runtime
// evaluation of `@provena/integrations/crust`'s barrel (`account.ts` begins
// with `import "server-only"`, which throws unconditionally outside
// `--conditions=react-server`). The actual adapter factories below are
// reached only through the dynamic `import()` in `crustAdapters()`, deferred
// until a caller with a real API key actually needs one -- so this module
// stays loadable under plain `tsx --test` for `sourcing-canary.test.ts` and
// `preview` mode, exactly like `ai-account-canary.ts`'s own dynamic imports
// of the Role/Company Brain OpenAI adapters.
import type {
  CrustAnySearchRequest,
  CrustCompanyCohortObservation,
  CrustCompanyCohortSearchRequest,
  CrustSearchAutocompleteField,
} from "@provena/integrations/crust";

/**
 * F14 (PRO-264). The four provider-facing anti-corruption compositions the
 * sourcing chat tool loop needs, each selected only by the existing
 * `CRUSTDATA_API_KEY` with no separate execution flag -- the same rule every
 * other Crust adapter in this boundary follows. This module is the one place
 * both `sourcing-chat-eval-record.ts` and `sourcing-canary.ts` get them from,
 * replacing the recorder's own former local duplicates
 * (`localSourcingChatResolve`/`localSourcingChatPreview`/
 * `localSourcingChatExplore`) so the two scripts cannot silently drift.
 *
 * Each composition mirrors its `apps/workflows/src/lib/sourcing-chat-*.ts`
 * counterpart exactly. It is not imported from there: scripts live outside
 * any deployable app, and there is no existing precedent for a script
 * reaching into `apps/workflows/src`.
 */

const findCompaniesFields = Object.freeze([
  "crustdata_company_id",
  "basic_info.name",
  "headcount.total",
  "headcount.growth_percent",
  "funding.last_round_type",
  "funding.last_fundraise_date",
  "revenue.acquisition_status",
] as const);

let crustAdaptersPromise:
  Promise<typeof import("@provena/integrations/crust")> | undefined;

/** The one deferred entry point into `@provena/integrations/crust`, cached
 * per process so a run composing several ports pays the dynamic import cost
 * once. Never called at module scope. */
function crustAdapters(): Promise<
  typeof import("@provena/integrations/crust")
> {
  crustAdaptersPromise ??= import("@provena/integrations/crust");
  return crustAdaptersPromise;
}

/** F8 (PRO-258). Mirrors `apps/workflows/src/lib/sourcing-chat-resolve.ts`. */
export async function createLocalSourcingChatResolve(
  apiKey: string | undefined,
): Promise<SourcingResolvePort> {
  if (apiKey === undefined) return unavailableSourcingResolve;

  const { createCrustCompanyIdentify, createCrustSearchAutocomplete } =
    await crustAdapters();
  const identify = createCrustCompanyIdentify({ apiKey, fetchApi: fetch });
  const autocomplete = createCrustSearchAutocomplete({
    apiKey,
    fetchApi: fetch,
  });

  return Object.freeze({
    async resolveCompanies(
      names: readonly string[],
      context: SourcingResolveCallContext,
    ) {
      const outcome = await identify.identify(names, context);
      if (outcome.outcome !== "accepted") {
        return Object.freeze({ outcome: "unavailable" as const });
      }
      return Object.freeze({
        outcome: "answered" as const,
        results: outcome.value.map((entry) =>
          Object.freeze({
            droppedCount: entry.droppedCount,
            matches: entry.matches,
            query: entry.query,
          }),
        ),
      });
    },
    async suggestValues(
      kind: Exclude<SourcingResolveKind, "company">,
      query: string,
      context: SourcingResolveCallContext,
    ) {
      const fields: readonly CrustSearchAutocompleteField[] =
        kind === "location"
          ? Object.freeze(["person_city", "person_region", "person_country"])
          : Object.freeze([kind]);
      const results = await Promise.all(
        fields.map(async (field) => {
          const outcome = await autocomplete.suggest(field, query, context);
          return Object.freeze({
            field,
            suggestions: outcome.outcome === "accepted" ? outcome.value : [],
          });
        }),
      );
      return Object.freeze({ outcome: "answered" as const, results });
    },
  });
}

/** F9 (PRO-259). Mirrors `apps/workflows/src/lib/sourcing-chat-preview.ts`. */
export async function createLocalSourcingChatPreview(
  apiKey: string | undefined,
): Promise<SourcingPeoplePreviewPort> {
  if (apiKey === undefined) return unavailableSourcingPeoplePreview;

  const { createCrustProfessionalSearch, crustProfessionalSearchProjectionV1 } =
    await crustAdapters();
  const port = createCrustProfessionalSearch({ apiKey, fetchApi: fetch });

  return Object.freeze({
    provider: "crust" as const,
    previewPeople: async (
      request: SourcingPeoplePreviewRequest,
      context: SourcingPeoplePreviewCallContext,
    ): Promise<SourcingPeoplePreviewOutcome> => {
      const wireRequest = {
        fields: [...crustProfessionalSearchProjectionV1],
        filters: request.compiled.filters,
        limit: request.limit,
        sorts: request.compiled.sorts,
      } as unknown as CrustAnySearchRequest;
      const outcome = await port.search(wireRequest, context);
      const creditsUsedMilli = outcome.metadata.creditsUsedMilli;
      if (outcome.outcome === "accepted") {
        return Object.freeze({
          creditsUsedMilli,
          dispatched: true as const,
          outcome: "accepted" as const,
          profiles: outcome.value.profiles,
          remarks: outcome.value.remarks,
          totalCount: outcome.value.totalCount,
          totalCountRelation: outcome.value.totalCountRelation,
        });
      }
      if (outcome.outcome === "ambiguous") {
        return Object.freeze({
          creditsUsedMilli,
          dispatched: true as const,
          outcome: "ambiguous" as const,
        });
      }
      return Object.freeze({
        creditsUsedMilli,
        dispatched: outcome.dispatched,
        errorCode: outcome.errorCode,
        outcome: "failed" as const,
      });
    },
  });
}

/** F10 (PRO-260). Mirrors `apps/workflows/src/lib/sourcing-chat-explore.ts`. */
export async function createLocalSourcingChatExplore(
  apiKey: string | undefined,
): Promise<SourcingExploreValuesPort> {
  if (apiKey === undefined) return unavailableSourcingExploreValues;

  const { createCrustSearchAutocomplete } = await crustAdapters();
  const autocomplete = createCrustSearchAutocomplete({
    apiKey,
    fetchApi: fetch,
  });

  return Object.freeze({
    async exploreValues(
      request: SourcingExploreValuesRequest,
      context: SourcingExploreValuesCallContext,
    ): Promise<SourcingExploreValuesOutcome> {
      const providerPath = sourcingFieldCatalogRow(request.field).providerPath;
      if (typeof providerPath !== "string") {
        return Object.freeze({ outcome: "unavailable" as const });
      }
      const outcome = await autocomplete.explore(
        { fieldPath: providerPath, query: request.query ?? "" },
        context,
      );
      if (outcome.outcome === "accepted") {
        return Object.freeze({
          outcome: "answered" as const,
          values: outcome.value,
        });
      }
      if (
        outcome.outcome === "failed" &&
        outcome.errorCode === "provider_invalid_request"
      ) {
        return Object.freeze({ outcome: "rejected" as const });
      }
      return Object.freeze({ outcome: "unavailable" as const });
    },
  });
}

function basisPointsToPercent(basisPoints: number | null): number | null {
  return basisPoints === null ? null : basisPoints / 100;
}

/** Mirrors `apps/workflows/src/lib/sourcing-chat-find-companies.ts`'s own
 * `toModelCompany` exactly (PRO-299): a nameless row is a provider data gap
 * and stays uncounted, while a named row whose canonical name fails the
 * filter-value literal rule is dropped too, but counted by the caller --
 * never rewritten, since a `past_company`/`current_company` exclude filter
 * compiles to `company_name not_in` on the exact grounded string. Exported
 * for `sourcing-local-tools.test.ts`: this module's dynamic
 * `@provena/integrations/crust` import trips `server-only` under
 * `tsx --test`, so the test drives this pure function directly rather than
 * the composed port. */
export function toModelCompany(
  observation: CrustCompanyCohortObservation,
): SourcingFindCompaniesCompany | null {
  if (observation.companyName === null) return null;
  if (!isCanonicalWireLiteral(observation.companyName)) return null;
  return Object.freeze({
    acquisitionStatus: observation.acquisitionStatus,
    companyId: observation.providerCompanyId,
    growth12mPercent: basisPointsToPercent(observation.headcountGrowth12mBp),
    growth3mPercent: basisPointsToPercent(observation.headcountGrowth3mBp),
    growth6mPercent: basisPointsToPercent(observation.headcountGrowth6mBp),
    headcount: observation.headcountTotal,
    lastFundingRoundType: observation.lastFundingRoundType,
    lastFundraiseOn: observation.lastFundraiseOn,
    name: observation.companyName,
  });
}

/**
 * F11 (PRO-261). Mirrors
 * `apps/workflows/src/lib/sourcing-chat-find-companies.ts`, new to this
 * shared module: neither the recorder nor the F14 plan's predecessor
 * composed `find_companies` locally before now.
 */
export async function createLocalSourcingChatFindCompanies(
  apiKey: string | undefined,
): Promise<SourcingFindCompaniesPort> {
  if (apiKey === undefined) return unavailableSourcingFindCompanies;

  const { createCrustCompanyCohortSearch } = await crustAdapters();
  const port = createCrustCompanyCohortSearch({ apiKey, fetchApi: fetch });

  return Object.freeze({
    provider: "crust" as const,
    findCompanies: async (
      request: SourcingFindCompaniesRequest,
      context: SourcingFindCompaniesCallContext,
    ): Promise<SourcingFindCompaniesOutcome> => {
      const wireRequest = {
        fields: [...findCompaniesFields],
        filters: request.compiled.filters,
        limit: request.limit,
        sorts: request.compiled.sorts.map((entry) => ({ ...entry })),
      } as unknown as CrustCompanyCohortSearchRequest;
      const outcome = await port.searchCompanyCohort(wireRequest, context);
      const creditsUsedMilli = outcome.metadata.creditsUsedMilli;
      if (outcome.outcome === "accepted") {
        const companies: SourcingFindCompaniesCompany[] = [];
        let droppedCount = 0;
        for (const observation of outcome.value.observations) {
          const company = toModelCompany(observation);
          if (company !== null) {
            companies.push(company);
          } else if (observation.companyName !== null) {
            droppedCount += 1;
          }
        }
        return Object.freeze({
          companies: Object.freeze(companies),
          creditsUsedMilli,
          dispatched: true as const,
          droppedCount,
          outcome: "accepted" as const,
          totalCount: outcome.value.totalCount,
        });
      }
      if (outcome.outcome === "ambiguous") {
        return Object.freeze({
          creditsUsedMilli,
          dispatched: true as const,
          outcome: "ambiguous" as const,
        });
      }
      return Object.freeze({
        creditsUsedMilli,
        dispatched: outcome.dispatched,
        errorCode: outcome.errorCode,
        outcome: "failed" as const,
      });
    },
  });
}

/**
 * The wire request one scan page sends. The provider's page cursor is
 * forwarded exactly as `apps/workflows/src/lib/sourcing-run-search.ts` does --
 * only when non-null, so page one omits it. A local scan that dropped it
 * would re-fetch page one on every page and spend real credits on the same
 * ranks. Pure and exported for `sourcing-local-tools.test.ts`: the composed
 * port's dynamic Crust import trips `server-only` under `tsx --test`.
 */
export function sourcingRunSearchWireRequest(
  request: SourcingRunSearchRequest,
  projection: readonly string[],
): CrustAnySearchRequest {
  return {
    fields: [...projection],
    filters: request.compiled.filters,
    limit: request.limit,
    sorts: request.compiled.sorts,
    ...(request.cursor === null || request.cursor === undefined
      ? {}
      : { cursor: request.cursor }),
  } as unknown as CrustAnySearchRequest;
}

/** F6 (PRO-256). Mirrors `apps/workflows/src/lib/sourcing-run-search.ts`. */
export async function createLocalSourcingRunSearch(
  apiKey: string | undefined,
): Promise<SourcingRunSearchPort> {
  if (apiKey === undefined) return unavailableSourcingRunSearch;

  const { createCrustProfessionalSearch, crustProfessionalSearchProjectionV1 } =
    await crustAdapters();
  const port = createCrustProfessionalSearch({ apiKey, fetchApi: fetch });

  return Object.freeze({
    provider: "crust" as const,
    search: async (
      request: SourcingRunSearchRequest,
      context: SourcingRunSearchCallContext,
    ): Promise<SourcingRunSearchOutcome> => {
      const wireRequest = sourcingRunSearchWireRequest(
        request,
        crustProfessionalSearchProjectionV1,
      );
      const outcome = await port.search(wireRequest, context);
      const metadata = Object.freeze({
        creditsUsedMilli: outcome.metadata.creditsUsedMilli,
      });
      if (outcome.outcome === "accepted") {
        return Object.freeze({
          cursorState: outcome.value.cursorState,
          dispatched: true,
          metadata,
          nextCursor: outcome.value.nextCursor,
          outcome: "accepted" as const,
          profiles: outcome.value.profiles,
          totalCount: outcome.value.totalCount,
        });
      }
      if (outcome.outcome === "ambiguous") {
        return Object.freeze({
          dispatched: true,
          metadata,
          outcome: "ambiguous" as const,
        });
      }
      return Object.freeze({
        dispatched: outcome.dispatched,
        errorCode: outcome.errorCode,
        metadata,
        outcome: "failed" as const,
      });
    },
  });
}

/**
 * A one-shot recording or canary run has no live job or claim to fence
 * against, so this executor-admission port always admits and records
 * progress as an inert no-op rather than reaching a database.
 */
export const alwaysAdmittingSourcingChatToolExecutorPort: SourcingChatToolExecutorPort =
  Object.freeze({
    admitSourcingChatLookup: async () =>
      Object.freeze({ outcome: "admitted" as const }),
    recordSourcingChatTurnProgress: async () =>
      Object.freeze({ outcome: "recorded" as const }),
  });

async function localCrustApiKey(): Promise<string | undefined> {
  const { apiKey } = (
    await import("@provena/config/crust-probe")
  ).loadCrustProbeConfig();
  return apiKey;
}

/** No-argument async factories reading the local `CRUSTDATA_API_KEY` through
 * the reviewed `@provena/config/crust-probe` bootstrap themselves, for a
 * caller (the recorder) that composes each port once per run rather than
 * threading a resolved key through its own preflight context. */
export async function localSourcingChatResolve(): Promise<SourcingResolvePort> {
  return createLocalSourcingChatResolve(await localCrustApiKey());
}
export async function localSourcingChatPreview(): Promise<SourcingPeoplePreviewPort> {
  return createLocalSourcingChatPreview(await localCrustApiKey());
}
export async function localSourcingChatExplore(): Promise<SourcingExploreValuesPort> {
  return createLocalSourcingChatExplore(await localCrustApiKey());
}
export async function localSourcingChatFindCompanies(): Promise<SourcingFindCompaniesPort> {
  return createLocalSourcingChatFindCompanies(await localCrustApiKey());
}
export async function localSourcingRunSearch(): Promise<SourcingRunSearchPort> {
  return createLocalSourcingRunSearch(await localCrustApiKey());
}

export interface LocalSourcingChatTools {
  readonly explore: SourcingExploreValuesPort;
  readonly findCompanies: SourcingFindCompaniesPort;
  readonly preview: SourcingPeoplePreviewPort;
  readonly resolve: SourcingResolvePort;
}

/** Composes all four ports from one Crust API key (or none, for a
 * provider-free run whose tool set is byte-identical to F4's tool-free
 * body). */
export async function createLocalSourcingChatTools(
  apiKey: string | undefined,
): Promise<LocalSourcingChatTools> {
  const [explore, findCompanies, preview, resolve] = await Promise.all([
    createLocalSourcingChatExplore(apiKey),
    createLocalSourcingChatFindCompanies(apiKey),
    createLocalSourcingChatPreview(apiKey),
    createLocalSourcingChatResolve(apiKey),
  ]);
  return Object.freeze({ explore, findCompanies, preview, resolve });
}

/**
 * Builds the full tool executor (not just its `toolSet`, unlike the
 * recorder's own former inline composition) from one Crust API key, a base
 * spec, a claim, a clock and an executor-admission port -- the same shape
 * both the recorder and the canary need, so composing it lives here rather
 * than being copied twice.
 */
export async function createLocalSourcingChatToolExecutor(options: {
  readonly apiKey: string | undefined;
  readonly baseSpec: SourcingSearchSpec | null;
  readonly claim: { readonly claimToken: string; readonly jobId: string };
  readonly clock: { readonly now: () => Date };
  readonly port: SourcingChatToolExecutorPort;
}) {
  const tools = await createLocalSourcingChatTools(options.apiKey);
  return createSourcingChatToolExecutor({
    baseSpec: options.baseSpec,
    baseVersionEstimated: false,
    claim: options.claim,
    clock: options.clock,
    // S4 (PRO-304): the estimate_checklist tool's own company-facts ports
    // are out of scope for these local F4-F13 recording/canary tools, so it
    // stays unoffered here exactly as an unconfigured deployable would leave
    // it.
    companyFacts: null,
    explore: tools.explore,
    findCompanies: tools.findCompanies,
    port: options.port,
    preview: tools.preview,
    resolve: tools.resolve,
  });
}

export { sourcingSearchSpecSchema };
