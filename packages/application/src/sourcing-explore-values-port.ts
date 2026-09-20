import type { SourcingExplorableFieldKey } from "@provena/contracts";

/**
 * F10 (PRO-260): the `explore_values` tool's one-lookup-per-call port,
 * declared locally rather than importing `packages/integrations` --
 * application owns ports, integrations implements them -- following
 * `sourcing-resolve-port.ts` and `sourcing-people-preview-port.ts`. `field`
 * is the closed, tested-against-the-catalog `SourcingExplorableFieldKey`
 * subset (never a wire provider path): the adapter
 * (`apps/workflows/src/lib/sourcing-chat-explore.ts`) maps the field
 * catalog's own `providerPath` before calling the Crust adapter, so this
 * port stays free of wire detail exactly like its siblings.
 */

export type SourcingExploreValuesCallContext = Readonly<{
  correlationId: string;
  deadline: Date;
}>;

export type SourcingExploreValuesRequest = Readonly<{
  field: SourcingExplorableFieldKey;
  /** Null asks for the field's most common values; a wire-literal string
   * narrows to that query stem. */
  query: string | null;
}>;

/**
 * `rejected` is the provider explicitly refusing this exact field or query
 * (its own 400), distinct from `unavailable`'s transient or environmental
 * failures (auth, credits, rate limiting, timeout, malformed response, or no
 * key configured) -- the tool executor turns `rejected` into a readable
 * status the model can read and `unavailable` into the same generic
 * `unavailable` status every other tool call failure uses.
 */
export type SourcingExploreValuesOutcome =
  | Readonly<{ outcome: "answered"; values: readonly string[] }>
  | Readonly<{ outcome: "rejected" }>
  | Readonly<{ outcome: "unavailable" }>;

export interface SourcingExploreValuesPort {
  /** One fixed-origin autocomplete call, never retried, paged or widened. */
  readonly exploreValues: (
    request: SourcingExploreValuesRequest,
    context: SourcingExploreValuesCallContext,
  ) => Promise<SourcingExploreValuesOutcome>;
}

export const unavailableSourcingExploreValues: SourcingExploreValuesPort =
  Object.freeze({
    exploreValues: async () =>
      Object.freeze({ outcome: "unavailable" as const }),
  });
