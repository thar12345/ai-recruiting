/**
 * PRO-485. The Exa side of the company-facts cache: it resolves each stint's
 * Exa company id to a snapshot through the company lookup the chat agent also
 * uses, so `ensureCompanyFacts` fills `app.company_facts` for an Exa run the
 * way the Crust adapter does for a Crust one.
 *
 * Exa has no lookup by id. The query is the employer's name from the profile
 * and only the entity whose `providerCompanyId` equals the stint's id is
 * accepted, so a similarly named company is never read as the employer. A
 * lookup that finds nothing still writes a snapshot with every fact null: the
 * miss is cached for thirty days like a hit and reads `unverified`, instead
 * of being paid for again on the next page. A lookup that fails writes
 * nothing, so a later page tries again.
 */

import type {
  CompanyFactsProviderPort,
  CompanySnapshotWrite,
} from "./sourcing-company-facts.ts";
import {
  boundSourcingCompanyDescription,
  type SourcingCompanyLookupCompany,
  type SourcingCompanyLookupPort,
} from "./sourcing-company-lookup-port.ts";

/** What one Exa company lookup is assumed to cost when the provider reported
 * none: 7,000 micro-dollars, the price of a search of up to ten results. */
export const exaCompanyLookupPriceMicroUsd = 7_000 as const;

const lookupResultCount = 5;
const maximumLookupQueryLength = 200;
const maximumNameLength = 500;
const roundTokenPattern = /^[a-z0-9][a-z0-9_]{0,79}$/u;
const isoDayPattern = /^(\d{4})-(\d{2})-(\d{2})/u;

export type ExaCompanyFactsContext = Readonly<{
  correlationId: string;
  /** Each lookup's own deadline is `now() + callTimeoutMilliseconds`. */
  now: () => Date;
  callTimeoutMilliseconds?: number;
  /** Told when a lookup is refused with a `Retry-After`, so the shared Exa
   * gate can hold every caller back; the page's lookups stop there. */
  onRateLimited?: (retryAfterMs: number) => Promise<void>;
}>;

function cleanName(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.replace(/[\u0000-\u001F\u007F-\u009F]/gu, "").trim();
  return trimmed === "" || trimmed.length > maximumNameLength ? null : trimmed;
}

/** "Series B" is `series_b`: the token the stage and round readers expect. A
 * name that is no token is absent evidence, never a guess. */
export function exaRoundToken(name: string | null | undefined): string | null {
  if (typeof name !== "string") return null;
  const token = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "_")
    .replace(/^_+|_+$/gu, "");
  return roundTokenPattern.test(token) ? token : null;
}

function validDay(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const match = isoDayPattern.exec(value.trim());
  if (match === null) return null;
  const candidate = `${match[1]}-${match[2]}-${match[3]}`;
  const parsed = new Date(`${candidate}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === candidate
    ? candidate
    : null;
}

function nonNegativeInteger(value: number | null): number | null {
  return value !== null && Number.isSafeInteger(value) && value >= 0
    ? value
    : null;
}

function emptySnapshot(
  providerCompanyId: string,
  name: string | null,
): CompanySnapshotWrite {
  return Object.freeze({
    acquisitionStatus: null,
    description: null,
    growthPctTwelveMonthToday: null,
    headcountTotal: null,
    ipoOn: null,
    lastFundraiseOn: null,
    lastRoundType: null,
    logoUrl: null,
    matched: false,
    name,
    provider: "exa" as const,
    providerCompanyId,
    totalInvestmentUsd: null,
    yearFounded: null,
  });
}

export function snapshotFromEntity(
  providerCompanyId: string,
  entity: SourcingCompanyLookupCompany,
  fallbackName: string | null,
): CompanySnapshotWrite {
  const foundedYear = entity.foundedYear;
  return Object.freeze({
    ...emptySnapshot(providerCompanyId, cleanName(entity.name) ?? fallbackName),
    description: boundSourcingCompanyDescription(entity.description),
    logoUrl: entity.logoUrl ?? null,
    matched: true,
    headcountTotal: nonNegativeInteger(entity.headcount),
    lastFundraiseOn: validDay(entity.latestRound?.date),
    lastRoundType: exaRoundToken(entity.latestRound?.name),
    totalInvestmentUsd: nonNegativeInteger(entity.fundingTotalUsd),
    yearFounded:
      foundedYear !== null &&
      Number.isSafeInteger(foundedYear) &&
      foundedYear >= 1600 &&
      foundedYear <= 2100
        ? foundedYear
        : null,
  });
}

export type ExaCompanyFactsProvider = CompanyFactsProviderPort &
  Readonly<{
    /** True once a lookup for this id has been sent on this page, whatever it
     * answered, so a later pass need not ask Exa about the same employer. */
    attempted: (providerCompanyId: string) => boolean;
  }>;

/**
 * `namesById` is the employer name each id carries in the page's profiles;
 * an id with no name cannot be looked up and is left unread. The port runs one
 * lookup per id and the caller sends one id per call, so every request passes
 * the Exa gate individually; calls may overlap, which the halt below is safe
 * for.
 */
export function createExaCompanyFactsProvider(
  lookup: SourcingCompanyLookupPort,
  namesById: ReadonlyMap<string, string | null>,
  context: ExaCompanyFactsContext,
): ExaCompanyFactsProvider {
  const timeout = context.callTimeoutMilliseconds ?? 30_000;
  // A refused, failed or ambiguous lookup ends the provider's lookups for the
  // page: the employers left unread stay unverified, and a later page tries
  // them again. The provider lives for one page.
  let halted = false;
  // Lookups already in flight when one is refused may be refused too; the
  // shared gate needs the cooldown once.
  let cooldownRecorded = false;
  const attemptedIds = new Set<string>();
  return Object.freeze({
    attempted: (providerCompanyId: string) =>
      attemptedIds.has(providerCompanyId),
    // Exa returns no headcount history or dated rounds to fetch.
    enrich: async () => Object.freeze({ creditsUsedMilli: null, results: [] }),
    halted: () => halted,
    name: "exa" as const,
    searchByIds: async (companyIds: readonly string[]) => {
      const results: CompanySnapshotWrite[] = [];
      let costMicroUsd: number | null = 0;
      for (const id of companyIds) {
        if (halted) break;
        const name = cleanName(namesById.get(id));
        if (name === null) continue;
        attemptedIds.add(id);
        const outcome = await lookup.lookup(
          {
            numResults: lookupResultCount,
            query: name.slice(0, maximumLookupQueryLength),
          },
          Object.freeze({
            correlationId: context.correlationId,
            deadline: new Date(context.now().getTime() + timeout),
          }),
        );
        const reported = outcome.metadata.costMicroUsd;
        if (outcome.outcome === "accepted") {
          costMicroUsd =
            costMicroUsd === null || reported === null
              ? null
              : costMicroUsd + reported;
          const entity = outcome.value.find(
            (candidate) => candidate.providerCompanyId === id,
          );
          results.push(
            entity === undefined
              ? emptySnapshot(id, name)
              : snapshotFromEntity(id, entity, name),
          );
          continue;
        }
        halted = true;
        // A refused request is not billed; one that may have been sent is, at
        // a price this caller cannot see.
        if (outcome.outcome === "ambiguous") costMicroUsd = null;
        else if (costMicroUsd !== null && reported !== null) {
          costMicroUsd += reported;
        }
        if (
          outcome.outcome === "failed" &&
          outcome.errorCode === "provider_rate_limited" &&
          outcome.metadata.retryAfterMs !== null &&
          !cooldownRecorded
        ) {
          cooldownRecorded = true;
          await context.onRateLimited?.(outcome.metadata.retryAfterMs);
        }
        break;
      }
      return Object.freeze({
        costMicroUsd,
        creditsUsedMilli: null,
        results: Object.freeze(results),
      });
    },
  });
}
