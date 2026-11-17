import "server-only";

import type {
  SourcingCompanyLookupPort,
  SourcingCompanyLookupRequest,
  SourcingRunSearchCallContext,
} from "@provena/application";
import {
  unavailableSourcingCompanyLookup,
  unknownExaCallMetadata,
} from "@provena/application";

import {
  exaCompanySearchRequestSchema,
  interpretExaCompanySearchResponse,
  type ExaInterpretedResponse,
  type ExaResponseIssue,
} from "./contract.ts";
import { runExaSearch } from "./http.ts";

/**
 * What a 200 answer held that the contract could not read: a rejected response
 * (`errorCode`) or results dropped from an accepted one. Codes, counts, schema
 * paths and the correlation id only, never a value from the body.
 */
export type ExaCompanySearchIssueReport = Readonly<{
  correlationId: string;
  droppedCount: number;
  errorCode:
    "provider_response_malformed" | "provider_response_over_cardinality" | null;
  issues: readonly ExaResponseIssue[];
}>;

export type ExaCompanySearchDiagnostics = Readonly<{
  /** Called once per answer with issues; the adapter has no logger of its own. */
  onResponseIssues?: (report: ExaCompanySearchIssueReport) => void;
}>;

export type ExaCompanySearchOptions = ExaCompanySearchDiagnostics &
  Readonly<{
    apiKey: string | null;
    fetchApi: typeof fetch;
    now?: () => number;
  }>;

function reportIssues(
  diagnostics: ExaCompanySearchDiagnostics,
  correlationId: string,
  interpreted: ExaInterpretedResponse<unknown>,
): void {
  const onResponseIssues = diagnostics.onResponseIssues;
  if (onResponseIssues === undefined) return;
  if (interpreted.ok && interpreted.droppedCount === 0) return;
  try {
    onResponseIssues({
      correlationId,
      droppedCount: interpreted.ok ? interpreted.droppedCount : 0,
      errorCode: interpreted.ok ? null : interpreted.errorCode,
      issues: interpreted.issues,
    });
  } catch {
    // The call is already paid for: a failing report must not lose its answer
    // or the caller's record of the cost.
  }
}

/** A frozen port that fails closed with `provider_not_configured`. */
export const unavailableExaCompanySearch: SourcingCompanyLookupPort =
  unavailableSourcingCompanyLookup;

/**
 * Fixed-origin Exa company lookup. Only `{query, category, numResults}` is
 * ever sent, and the port exposes no other control.
 */
export function createExaCompanySearchFromFetch(
  options: ExaCompanySearchOptions,
): SourcingCompanyLookupPort {
  const apiKey = options.apiKey?.trim();
  if (!apiKey) return unavailableExaCompanySearch;
  const transport = {
    apiKey,
    fetchApi: options.fetchApi,
    now: options.now ?? Date.now,
  };
  return Object.freeze({
    provider: "exa",
    lookup: async (
      request: SourcingCompanyLookupRequest,
      context: SourcingRunSearchCallContext,
    ) => {
      const parsed = exaCompanySearchRequestSchema.safeParse({
        query: request.query,
        category: "company",
        numResults: request.numResults,
      });
      if (!parsed.success)
        return {
          outcome: "failed" as const,
          errorCode: "provider_invalid_request" as const,
          retryable: false,
          dispatched: false,
          metadata: unknownExaCallMetadata,
        };
      return runExaSearch(transport, parsed.data, context, (body) => {
        const interpreted = interpretExaCompanySearchResponse(body);
        reportIssues(options, context.correlationId, interpreted);
        return interpreted;
      });
    },
  });
}

/** The real client: the composition root passes the key, this file never reads env. */
export function createExaCompanySearch(
  apiKey: string | null,
  diagnostics: ExaCompanySearchDiagnostics = {},
): SourcingCompanyLookupPort {
  return createExaCompanySearchFromFetch({
    ...diagnostics,
    apiKey,
    fetchApi: fetch,
  });
}
