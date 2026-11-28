import type {
  ChangeType,
  MarketCompanyKey,
  SampleChange,
  SampleDatabase,
  SampleMarketCompany,
  SampleMarketSignal,
  SampleRefreshDelta,
  SampleRefreshRun,
  SignalStrength,
} from "../sample-data/database";

const opennessWeights = {
  low: 10,
  medium: 20,
  high: 30,
} as const satisfies Record<SignalStrength, number>;

/** The order the Updates summary lists change types in. */
export const changeTypeOrder = [
  "companyAdded",
  "signalGained",
  "signalLost",
  "wentDormant",
  "funding",
  "headcount",
  "openness",
] as const satisfies readonly ChangeType[];

export type DerivedCompany = SampleMarketCompany & {
  readonly headcount: number;
  /** The change from five months before the latest point, as a fraction. */
  readonly sixMonthChange: number;
  readonly openness: number;
  readonly liveSignals: readonly SampleMarketSignal[];
};

function compareText(left: string, right: string): number {
  return left.localeCompare(right, "en");
}

function timeOf(startedAt: string | null): number {
  return startedAt === null ? Number.POSITIVE_INFINITY : Date.parse(startedAt);
}

/** Openness adds up the live signals of a company that is still checked. */
export function opennessOf(
  company: SampleMarketCompany,
  signals: readonly SampleMarketSignal[],
): number {
  if (company.trackingStatus === "dormant") return 0;

  return signals
    .filter((signal) => signal.companyKey === company.key)
    .reduce((total, signal) => total + opennessWeights[signal.strength], 0);
}

/** The Companies table: tracked first, then most open, then by name. */
export function deriveCompanies(
  dataset: SampleDatabase,
): readonly DerivedCompany[] {
  return dataset.companies
    .map((company): DerivedCompany => {
      const series = company.headcountSeries;
      const headcount = series.at(-1) ?? 0;
      const sixMonthsAgo = series[5] ?? headcount;

      return {
        ...company,
        headcount,
        sixMonthChange:
          sixMonthsAgo === 0 ? 0 : (headcount - sixMonthsAgo) / sixMonthsAgo,
        openness: opennessOf(company, dataset.signals),
        liveSignals: dataset.signals.filter(
          (signal) => signal.companyKey === company.key,
        ),
      };
    })
    .toSorted(
      (left, right) =>
        Number(left.trackingStatus === "dormant") -
          Number(right.trackingStatus === "dormant") ||
        right.openness - left.openness ||
        compareText(left.name, right.name),
    );
}

export function companyName(
  dataset: SampleDatabase,
  key: MarketCompanyKey,
): string {
  return dataset.companies.find((company) => company.key === key)?.name ?? key;
}

/** The Signals table: newest first, then by company name. */
export function sortSignals(
  dataset: SampleDatabase,
): readonly SampleMarketSignal[] {
  return dataset.signals.toSorted(
    (left, right) =>
      Date.parse(right.occurredOn) - Date.parse(left.occurredOn) ||
      compareText(
        companyName(dataset, left.companyKey),
        companyName(dataset, right.companyKey),
      ),
  );
}

/** The Refresh runs table: newest first, a run just made before them all. */
export function sortRuns(
  runs: readonly SampleRefreshRun[],
): readonly SampleRefreshRun[] {
  return runs.toSorted(
    (left, right) => timeOf(right.startedAt) - timeOf(left.startedAt),
  );
}

export type ChangeSummary = {
  readonly type: ChangeType;
  readonly count: number;
};

/** How many changes of each type, in the fixed order, leaving out the zeros. */
export function summarizeChanges(
  changes: readonly SampleChange[],
): readonly ChangeSummary[] {
  return changeTypeOrder
    .map((type) => ({
      type,
      count: changes.filter((change) => change.type === type).length,
    }))
    .filter((summary) => summary.count > 0);
}

/** Cents spent today across every run, scheduled or manual. */
export function todaySpendCents(dataset: SampleDatabase): number {
  const today = dataset.today.slice(0, 10);

  return dataset.runs
    .filter(
      (run) => run.startedAt === null || run.startedAt.slice(0, 10) === today,
    )
    .reduce((total, run) => total + run.spendCents, 0);
}

export function capLeftCents(dataset: SampleDatabase): number {
  return Math.max(0, dataset.dailyCapCents - todaySpendCents(dataset));
}

/** A manual refresh needs the cap left to cover its estimated spend. */
export function canRefresh(dataset: SampleDatabase): boolean {
  return capLeftCents(dataset) >= dataset.manualRunEstimateCents;
}

/** How many manual refreshes this visit has made so far. */
export function manualRunsThisVisit(dataset: SampleDatabase): number {
  return dataset.runs.filter((run) => run.startedAt === null).length;
}

/** The dataset after one manual refresh. The input is never changed. */
export function applyRefresh(
  dataset: SampleDatabase,
  delta: SampleRefreshDelta,
): { readonly dataset: SampleDatabase; readonly run: SampleRefreshRun } {
  const run: SampleRefreshRun = {
    ...delta.run,
    id: `run-manual-visit-${manualRunsThisVisit(dataset) + 1}`,
    startedAt: null,
    trigger: "manual",
  };

  return {
    run,
    dataset: {
      ...dataset,
      companies: dataset.companies.map((company) => {
        const headcount = delta.headcounts.find(
          (item) => item.companyKey === company.key,
        );
        const history = delta.history
          .filter((item) => item.companyKey === company.key)
          .map((item) => ({
            date: null,
            type: item.type,
            detail: item.detail,
          }));
        if (headcount === undefined && history.length === 0) return company;

        return {
          ...company,
          headcountSeries:
            headcount === undefined
              ? company.headcountSeries
              : [...company.headcountSeries.slice(0, -1), headcount.headcount],
          history: [...history, ...company.history],
        };
      }),
      signals: [...dataset.signals, ...delta.signals],
      runs: [run, ...dataset.runs],
      changes: delta.changes,
      changesRunId: run.id,
    },
  };
}
