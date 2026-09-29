import type { SourcingResolveKind } from "@provena/contracts";

/**
 * The port `packages/application/src/sourcing-chat-tools.ts` depends on for
 * the `resolve` tool, declared locally rather than importing
 * `packages/integrations` -- application owns ports, integrations implements
 * them -- following `sourcing-run-search-port.ts`. Wire detail (URLs, field
 * paths, HTTP mechanics) stays in `packages/integrations/src/crust`; this
 * port is narrower than the Crust adapters' own outcome shapes -- no
 * `privateRequestId`, because a resolve outcome crosses into the tool
 * executor and, wrapped as an untrusted tool result, into the model's own
 * context.
 */

export type SourcingResolveCallContext = Readonly<{
  correlationId: string;
  deadline: Date;
}>;

/** One company match. `confidence` is the provider's own `0..1` score. */
export type SourcingResolvedCompany = Readonly<{
  companyId: number;
  confidence: number;
  domain: string | null;
  name: string;
}>;

/** One input name's identify result: zero to three matches, most confident
 * first. `droppedCount` is how many of this query's would-be matches the
 * adapter itself dropped for failing the filter-value literal rule (PRO-299)
 * -- never rewritten, because a `past_company`/`current_company` exclude
 * filter compiles to `company_name not_in` on the exact grounded string, so
 * an edited name would silently stop excluding the real company. */
export type SourcingResolveCompanyResult = Readonly<{
  droppedCount: number;
  matches: readonly SourcingResolvedCompany[];
  query: string;
}>;

export type SourcingResolveCompaniesOutcome =
  | Readonly<{
      outcome: "answered";
      results: readonly SourcingResolveCompanyResult[];
    }>
  | Readonly<{ outcome: "unavailable" }>;

/** One autocomplete field's suggestions for a query. `field` is the closed
 * catalog key results are labelled with (`person_city`, `person_region`,
 * `person_country` for the `location` kind's three calls; the kind name
 * itself for every other kind). */
export type SourcingSuggestedField = Readonly<{
  field: string;
  suggestions: readonly string[];
}>;

export type SourcingSuggestValuesOutcome =
  | Readonly<{
      outcome: "answered";
      results: readonly SourcingSuggestedField[];
    }>
  | Readonly<{ outcome: "unavailable" }>;

export interface SourcingResolvePort {
  /** One batched `/company/identify` call for up to twenty-five names. */
  readonly resolveCompanies: (
    names: readonly string[],
    context: SourcingResolveCallContext,
  ) => Promise<SourcingResolveCompaniesOutcome>;
  /** One autocomplete query for every non-company kind. `location` fans out
   * to three provider calls (city, region, country) and returns all three
   * labelled fields together; every other kind returns exactly one. */
  readonly suggestValues: (
    kind: Exclude<SourcingResolveKind, "company">,
    query: string,
    context: SourcingResolveCallContext,
  ) => Promise<SourcingSuggestValuesOutcome>;
}

export const unavailableSourcingResolve: SourcingResolvePort = Object.freeze({
  resolveCompanies: async () =>
    Object.freeze({ outcome: "unavailable" as const }),
  suggestValues: async () => Object.freeze({ outcome: "unavailable" as const }),
});
