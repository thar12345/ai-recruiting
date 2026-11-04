/**
 * S4 (PRO-304). Runs the `estimate_checklist` tool's one paid 100-person
 * sample through the same real checklist evaluator a full scan uses, so the
 * agent (and the Member) see an honest Match/Near-miss rate and pool size
 * *before* anyone spends credits on a full scan. Company facts for an
 * `employer_definition` requirement or `employer_growth` preference are
 * fetched too, trimmed to a fixed credit ceiling (owner decision 2) so the
 * estimate itself never spends more than a small, predictable amount:
 * uncached employers are fetched most-frequent-first, and a batch is never
 * dispatched once the ceiling is spent.
 *
 * Admission for the one people-search call is the caller's job (the
 * `estimate_checklist` tool executor admits through the shared `search`
 * endpoint gate before calling this, mirroring `preview_people`'s own
 * ladder); company-facts admission is `ensureCompanyFacts`'s own, through
 * its injected `CompanyFactsStorePort.admit`.
 */

import {
  sourcingChatEstimateCompanySnapshotPriceMilli,
  sourcingChatEstimatePeoplePagePriceMilli,
  sourcingChatEstimateSampleSize,
  type SourcingChatTurnEstimate,
  type SourcingChecklistSpec,
} from "@provena/contracts";

import { evaluateSourcingChecklist } from "./sourcing-checklist-evaluator.ts";
import {
  ensureCompanyFacts,
  sourcingScanPageCap,
  type CompanyFactsClockPort,
  type CompanyFactsProviderPort,
  type CompanyFactsView,
} from "./sourcing-company-facts.ts";
import {
  collectSnapshotCompanyIds,
  selectRowsNeedingCompanyFacts,
} from "./sourcing-company-facts-selection.ts";
import { readProfile } from "./sourcing-profile-facts.ts";
import {
  requirementPassCountsForPage,
  sourcingChecklistSpecNeedsCompanyFacts,
  type SourcingRunScanCompanyFactsStore,
} from "./sourcing-run-scan.ts";
import { normalizeSourcingSearchRows } from "./sourcing-run-normalizer.ts";
import type {
  SourcingPeoplePreviewCallContext,
  SourcingPeoplePreviewPort,
} from "./sourcing-people-preview-port.ts";
import type { CompiledSourcingSearch } from "./sourcing-search-compiler.ts";

/** Mirrors `claim_sourcing_run_page`'s own SQL page cap (forty pages of one
 * hundred profiles each) -- the backstop `projectSourcingChecklistScan` also
 * respects when projecting a requested match count no sample rate could
 * satisfy within it. */
export const sourcingChecklistScanPageCap = sourcingScanPageCap;

export type ProjectSourcingChecklistScanOptions = Readonly<{
  /** This page's own observed company-facts spend, reused as a per-page
   * estimate for a future page: each scan page introduces new people (and
   * so, roughly, new employers), so a future page's company-facts cost is
   * projected at the same rate this one sample page spent. */
  companyCreditsPerPageMilli: number;
  /** Matches per 100 scanned -- the sample's own rate, since the S2 scan's
   * own page size is 100. */
  matchesPer100: number;
  pageCreditsMilli: number;
  requestedMatchCount: number;
}>;

/**
 * Pure projection of a requested scan's page count and credit spend from an
 * observed matches-per-page rate, capped at the S2 page cap. Exported so the
 * web Run card can call it again for whatever match count the CPL actually
 * chooses, not just the default the estimate itself stores. `null` when the
 * rate is zero -- a rate of zero cannot project a page count.
 */
export function projectSourcingChecklistScan(
  options: ProjectSourcingChecklistScanOptions,
): SourcingChatTurnEstimate["projection"] {
  const {
    companyCreditsPerPageMilli,
    matchesPer100,
    pageCreditsMilli,
    requestedMatchCount,
  } = options;
  if (matchesPer100 <= 0) return null;
  const rawPages = Math.ceil(requestedMatchCount / matchesPer100);
  const pages = Math.min(rawPages, sourcingChecklistScanPageCap);
  const exceedsPageCap = rawPages > sourcingChecklistScanPageCap;
  const creditsMilli = pages * (pageCreditsMilli + companyCreditsPerPageMilli);
  return Object.freeze({
    creditsMilli,
    exceedsPageCap,
    pages,
    requestedMatchCount,
  });
}

/** Default `requestedMatchCount` the stored estimate's own `projection`
 * reflects; the Run card re-projects for whatever count the CPL chooses. */
const defaultProjectionMatchCount = 50;

function isRecordWithCompanyId(
  value: unknown,
): value is Readonly<{ providerCompanyId: string | null }> {
  return typeof value === "object" && value !== null;
}

/** How many *distinct sample people* mention each employer -- never a raw
 * employment-entry count, so a person listing the same employer in both
 * current and past employment (a rehire) counts once. Ties broken by the
 * caller's own stable sort (ascending id), so the result is deterministic. */
function frequencyOrderedEmployerIds(
  rows: readonly Readonly<{ profileJson: unknown }>[],
  candidateIds: ReadonlySet<string>,
): readonly string[] {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const profile = readProfile(row.profileJson);
    const seenThisRow = new Set<string>();
    for (const entry of [
      ...profile.currentEmployment,
      ...profile.pastEmployment,
    ]) {
      if (
        isRecordWithCompanyId(entry) &&
        entry.providerCompanyId !== null &&
        candidateIds.has(entry.providerCompanyId) &&
        !seenThisRow.has(entry.providerCompanyId)
      ) {
        seenThisRow.add(entry.providerCompanyId);
        counts.set(
          entry.providerCompanyId,
          (counts.get(entry.providerCompanyId) ?? 0) + 1,
        );
      }
    }
  }
  return Object.freeze(
    [...candidateIds].sort((left, right) => {
      const byFrequency = (counts.get(right) ?? 0) - (counts.get(left) ?? 0);
      return byFrequency !== 0 ? byFrequency : left < right ? -1 : 1;
    }),
  );
}

export type SourcingChecklistEstimatePorts = Readonly<{
  companyFactsProvider: CompanyFactsProviderPort;
  /** Job-agnostic, following `SourcingRunScanCompanyFactsStore`'s own shape:
   * `admitCompanyFactFetch` carries no claim identity of its own, so this
   * module binds it to the estimate's own `jobId`/`claimToken` before
   * handing `ensureCompanyFacts` a real `CompanyFactsStorePort`. */
  companyFactsStore: SourcingRunScanCompanyFactsStore;
  preview: SourcingPeoplePreviewPort;
}>;

export type RunSourcingChecklistEstimateOptions = Readonly<{
  asOfDateUtc: string;
  /** Fixed at `sourcingChatEstimateCeilingMilli` in production; a parameter
   * here so the pre-dispatch guard and the trimming math stay testable
   * against other values without a second implementation. */
  ceilingMilli: number;
  claimToken: string;
  clock: CompanyFactsClockPort;
  compiled: CompiledSourcingSearch;
  /** The deadline for this estimate's own work (people sample plus company
   * facts), independent of the turn's own overall loop deadline -- the
   * caller is responsible for keeping it comfortably inside that budget. */
  deadline: Date;
  jobId: string;
  ports: SourcingChecklistEstimatePorts;
  previewContext: SourcingPeoplePreviewCallContext;
  spec: SourcingChecklistSpec;
}>;

export type RunSourcingChecklistEstimateResult =
  | Readonly<{ estimate: SourcingChatTurnEstimate; outcome: "estimated" }>
  | Readonly<{ outcome: "ceiling_too_small" }>
  | Readonly<{ outcome: "unavailable" }>;

/**
 * Runs one `estimate_checklist` sample: a fixed 100-person `preview_people`-
 * style search dispatch, the real checklist evaluator over the results, and
 * (only when the spec actually needs it) a trimmed company-facts fetch. Pure
 * except for the two injected provider/store ports; no admission of its own
 * for the people sample -- the caller admits before calling this, exactly
 * like `preview_people`'s own tool handler does.
 */
export async function runSourcingChecklistEstimate(
  options: RunSourcingChecklistEstimateOptions,
): Promise<RunSourcingChecklistEstimateResult> {
  const {
    asOfDateUtc,
    ceilingMilli,
    claimToken,
    clock,
    compiled,
    deadline,
    jobId,
    ports,
    previewContext,
    spec,
  } = options;

  if (sourcingChatEstimatePeoplePagePriceMilli > ceilingMilli) {
    return Object.freeze({ outcome: "ceiling_too_small" as const });
  }

  const previewOutcome = await ports.preview.previewPeople(
    { compiled, limit: sourcingChatEstimateSampleSize },
    previewContext,
  );

  if (previewOutcome.outcome !== "accepted") {
    return Object.freeze({ outcome: "unavailable" as const });
  }

  const peopleCreditsMilli =
    previewOutcome.creditsUsedMilli ?? sourcingChatEstimatePeoplePagePriceMilli;

  const normalized = await normalizeSourcingSearchRows(previewOutcome.profiles);
  const evaluatorInputRows = normalized.accepted.map((row) => ({
    profileJson: row.profileJson,
    providerRank: row.providerRank,
  }));

  // Only rows whose pass/fail company facts can still change are priced, so
  // the estimate charges what a scan page would actually fetch, which is only
  // the employers the spec's quantifiers read (PRO-324).
  const neededIds = sourcingChecklistSpecNeedsCompanyFacts(spec)
    ? collectSnapshotCompanyIds(
        spec,
        selectRowsNeedingCompanyFacts(spec, evaluatorInputRows, asOfDateUtc),
        asOfDateUtc,
      )
    : Object.freeze([] as readonly string[]);

  let companyFacts: ReadonlyMap<string, CompanyFactsView> = new Map();
  let companyCreditsUsedMilli = 0;
  let cachedCount = 0;
  let fetchedCount = 0;

  if (neededIds.length > 0) {
    const initialFacts = await ports.companyFactsStore.loadCompanyFacts(
      "crust",
      neededIds,
    );
    const cachedIds = neededIds.filter(
      (id) => initialFacts.get(id)?.snapshotObservedAt != null,
    );
    const uncachedIds = new Set(
      neededIds.filter((id) => !cachedIds.includes(id)),
    );
    cachedCount = cachedIds.length;

    const remainingBudgetMilli = ceilingMilli - peopleCreditsMilli;
    const maxAffordable = Math.max(
      0,
      Math.floor(
        remainingBudgetMilli / sourcingChatEstimateCompanySnapshotPriceMilli,
      ),
    );
    const orderedUncached = frequencyOrderedEmployerIds(
      evaluatorInputRows,
      uncachedIds,
    );
    const trimmedUncached = orderedUncached.slice(0, maxAffordable);
    const fetchIds = Object.freeze([...cachedIds, ...trimmedUncached]);

    if (fetchIds.length > 0) {
      const ensured = await ensureCompanyFacts({
        claimToken,
        clock,
        companyIds: fetchIds,
        deadline,
        jobId,
        // The estimate never fetches company history: it only ever needs a
        // snapshot's categorical/growth-today fields, never the "while
        // there" figure a `preview_people`-style sample cannot ground in a
        // dated stint the same way a full scan's persisted rows can. Stage
        // and size are read from the same snapshot: while the person was
        // there only when its dated last round proves it, otherwise a stage
        // is not known and a size is today's. A "raised within" milestone is
        // read from the same snapshot and any cached rounds; one they cannot
        // settle is not known.
        planHistory: () => [],
        provider: ports.companyFactsProvider,
        // Never read: `planHistory` always returns `[]`, so
        // `ensureCompanyFacts` never reaches its `reserveHistory` call this
        // field would key. The chat job's own id is a valid, always-present
        // placeholder for a parameter this call path cannot exercise.
        runId: jobId,
        // Binds the store's job-agnostic `admitCompanyFactFetch` to this
        // estimate's own claim, mirroring `runSourcingScanPage`'s identical
        // binding for a scan page's own claim.
        store: {
          admit: (endpoint) =>
            ports.companyFactsStore.admitCompanyFactFetch(
              jobId,
              claimToken,
              endpoint,
            ),
          loadCompanyFacts: ports.companyFactsStore.loadCompanyFacts,
          recordHistory: ports.companyFactsStore.recordHistory,
          recordSnapshots: ports.companyFactsStore.recordSnapshots,
          reserveHistory: ports.companyFactsStore.reserveHistory,
          reserveSnapshots: ports.companyFactsStore.reserveSnapshots,
        },
      });
      companyFacts = ensured.facts;
      companyCreditsUsedMilli = ensured.companyCreditsUsedMilli;
      fetchedCount = trimmedUncached.filter(
        (id) => ensured.facts.get(id)?.snapshotObservedAt != null,
      ).length;
    } else {
      companyFacts = initialFacts;
    }
  }

  const evaluated = evaluateSourcingChecklist(spec, evaluatorInputRows, {
    asOfDateUtc,
    companyFacts,
  });

  const matchCount = evaluated.filter((row) => row.band === "match").length;
  const nearMissCount = evaluated.filter(
    (row) => row.band === "near_miss",
  ).length;

  const requirementPassCounts = requirementPassCountsForPage(
    spec.requirements.map((requirement) => requirement.id),
    evaluated,
  );

  // Scaled to a 100-person rate rather than assumed to equal `matchCount`
  // directly: the sample can come back smaller than
  // `sourcingChatEstimateSampleSize` (a small pool, or a few quarantined
  // rows), and a future scan page is still sized at 100.
  const matchesPer100 =
    normalized.accepted.length > 0
      ? (matchCount * 100) / normalized.accepted.length
      : 0;

  const projection = projectSourcingChecklistScan({
    companyCreditsPerPageMilli: companyCreditsUsedMilli,
    matchesPer100,
    pageCreditsMilli: sourcingChatEstimatePeoplePagePriceMilli,
    requestedMatchCount: defaultProjectionMatchCount,
  });

  const estimate = Object.freeze({
    companyCreditsMilli: companyCreditsUsedMilli,
    companyFacts: Object.freeze({
      cached: cachedCount,
      fetched: fetchedCount,
      needed: neededIds.length,
      unfetched: Math.max(0, neededIds.length - cachedCount - fetchedCount),
    }),
    matchCount,
    nearMissCount,
    peopleCreditsMilli,
    projection,
    requirementPassCounts,
    sampleSize: normalized.accepted.length,
    scannedCount: normalized.accepted.length,
    totalCount: previewOutcome.totalCount,
    totalCountRelation: previewOutcome.totalCountRelation,
  }) as SourcingChatTurnEstimate;

  return Object.freeze({ estimate, outcome: "estimated" as const });
}
