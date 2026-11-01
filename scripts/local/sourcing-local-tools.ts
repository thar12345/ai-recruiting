import {
  unavailableExaSourcingRunSearch,
  unavailableSourcingCompanyLookup,
  type ExaSourcingRunSearchPort,
  type SourcingCompanyLookupPort,
} from "@provena/application";

/**
 * PRO-490. The Exa ports a local canary or recorder hands the chat turn and
 * the scan, composed the way `apps/workflows/src/lib/exa-sourcing-search.ts`
 * composes them for the deployed worker. It mirrors that function rather than
 * importing it: scripts live outside any deployable app, and no script
 * reaches into `apps/workflows/src`.
 *
 * `@provena/integrations/exa` begins with `import "server-only"`, which throws
 * unconditionally outside `--conditions=react-server`, so the adapters are
 * reached only through one deferred `import()` behind a key. This module stays
 * loadable under plain `tsx --test`, and a run with no `EXA_API_KEY` builds no
 * adapter at all.
 */

export type LocalExaSourcingPorts = Readonly<{
  companyLookup: SourcingCompanyLookupPort;
  /** False when no key was given: both ports are then the unavailable ones. */
  configured: boolean;
  peopleSearch: ExaSourcingRunSearchPort;
}>;

let exaAdaptersPromise:
  Promise<typeof import("@provena/integrations/exa")> | undefined;

function exaAdapters(): Promise<typeof import("@provena/integrations/exa")> {
  exaAdaptersPromise ??= import("@provena/integrations/exa");
  return exaAdaptersPromise;
}

/**
 * The company lookup and people search for one Exa key, or the two
 * `unavailable*` ports (answering `provider_not_configured`, never reaching a
 * provider) when there is none.
 */
export async function createLocalExaSourcingPorts(
  apiKey: string | undefined,
): Promise<LocalExaSourcingPorts> {
  if (apiKey === undefined) {
    return Object.freeze({
      companyLookup: unavailableSourcingCompanyLookup,
      configured: false,
      peopleSearch: unavailableExaSourcingRunSearch,
    });
  }
  const { createExaCompanySearch, createExaPeopleSearch } = await exaAdapters();
  return Object.freeze({
    companyLookup: createExaCompanySearch(apiKey),
    configured: true,
    peopleSearch: createExaPeopleSearch(apiKey),
  });
}
